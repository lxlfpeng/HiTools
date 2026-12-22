export type Format = 'hex' | 'rgb' | 'hsl' | 'hsv' | 'argb'

// Hue is in degrees. Saturation, value and alpha are fractions.
export interface Color {
  h: number
  s: number
  v: number
  a: number
}

function fromRgb(r: number, g: number, b: number, a: number): Color {
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)
  let sector = 0
  if (delta) {
    if (max === r) sector = (g - b) / delta
    else if (max === g) sector = (b - r) / delta + 2
    else sector = (r - g) / delta + 4
  }
  return { h: (sector * 60 + 360) % 360, s: max ? delta / max : 0, v: max / 255, a }
}

function parseHex(text: string, android: boolean) {
  let digits = text.replace(android ? /^(#|0x)/ : /^#/, '')
  if (!/^[0-9a-f]+$/.test(digits)) return null
  if (digits.length === 3 || digits.length === 4) digits = digits.replace(/./g, '$&$&')
  if (!android && digits.length === 6) digits += 'ff'
  if (digits.length !== 8) return null
  if (android) digits = digits.slice(2) + digits.slice(0, 2)
  const byte = (index: number) => parseInt(digits.slice(index, index + 2), 16)
  return fromRgb(byte(0), byte(2), byte(4), byte(6) / 255)
}

const decimal = /^[+-]?(?:\d*\.)?\d+$/
function channel(token: string, max: number) {
  const percent = token.endsWith('%')
  const value = percent ? token.slice(0, -1) : token
  if (!decimal.test(value)) return NaN
  const fraction = Number(value) / (percent ? 100 : max)
  return fraction >= 0 && fraction <= 1 ? fraction : NaN
}

export function parseColor(format: Format, input: string): Color | null {
  const text = input.trim().toLowerCase()
  if (format === 'hex' || format === 'argb') return parseHex(text, format === 'argb')

  const fn = /^(rgb|hsl|hsv)(a?)\((.*)\)$/.exec(text)
  if (fn && fn[1] !== format) return null
  const body = fn ? fn[3].trim() : text
  let parts: string[]
  let alpha: string | undefined
  if (body.includes(',')) {
    parts = body.split(',').map((part) => part.trim())
    if (parts.length === 4) alpha = parts.pop()
  } else {
    const segments = body.split(/\s*\/\s*/)
    if (segments.length > 2) return null
    parts = segments[0].split(/\s+/)
    alpha = segments[1]
  }
  if (parts.length !== 3 || (fn?.[2] && alpha === undefined)) return null
  const a = alpha === undefined ? 1 : channel(alpha, 1)
  if (!Number.isFinite(a)) return null
  if (format === 'rgb') {
    const [r, g, b] = parts.map((part) => channel(part, 255) * 255)
    return [r, g, b].every(Number.isFinite) ? fromRgb(r, g, b, a) : null
  }
  const hue = parts[0].replace(/deg$/, '')
  const h = ((Number(hue) % 360) + 360) % 360
  const s = channel(parts[1], 100)
  const third = channel(parts[2], 100)
  if (!decimal.test(hue) || ![h, s, third].every(Number.isFinite)) return null
  if (format === 'hsv') return { h, s, v: third, a }

  const lightness = third
  const v = lightness + s * Math.min(lightness, 1 - lightness)
  return { h, s: v ? 2 * (1 - lightness / v) : 0, v, a }
}

function rounded(value: number, precision = 2) {
  return Number(value.toFixed(precision))
}

export function formatColor({ h, s, v, a }: Color): Record<Format, string> {
  const chroma = s * v
  const lightness = v - chroma / 2
  // Compute 2 * (1 - lightness) without losing tiny chroma near white.
  const range = lightness > 0.5 ? 2 * (1 - v) + chroma : 2 * lightness
  const hslSaturation = range ? chroma / range : 0
  // Each RGB component follows the same six-sector curve, shifted by 120°.
  const rgb = [5, 3, 1].map((offset) => {
    const k = (h / 60 + offset) % 6
    const value = v - chroma * Math.max(0, Math.min(k, 4 - k, 1))
    return Math.round(value * 255 + 1e-10)
  })
  const hex = (byte: number) => byte.toString(16).padStart(2, '0').toUpperCase()
  const digits = rgb.map(hex).join('')
  const alpha = hex(Math.round(a * 255))
  const percent = (value: number) => rounded(value * 100) + '%'
  const fn = (name: string, values: string) =>
    a === 1 ? `${name}(${values})` : `${name}a(${values}, ${rounded(a, 4)})`
  return {
    hex: '#' + digits + (a === 1 ? '' : alpha),
    rgb: fn('rgb', rgb.join(', ')),
    hsl: fn('hsl', [rounded(h), percent(hslSaturation), percent(lightness)].join(', ')),
    hsv: fn('hsv', [rounded(h), percent(s), percent(v)].join(', ')),
    argb: '#' + alpha + digits
  }
}
