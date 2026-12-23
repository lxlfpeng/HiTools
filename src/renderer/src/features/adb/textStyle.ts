import type { Box, Widget } from './layoutTree'
import type { NativeTextStyle } from '../../../../shared/adb'

export function textRoute(item: Widget) {
  const path = []
  for (let n = item; n.parent; n = n.parent) {
    const index = n.element.getAttribute('index')
    if (!index || !/^\d{1,6}$/.test(index)) return
    path.unshift(index)
  }
  return ['0', ...path].join('.')
}

export function matchesText(item: Widget, style: NativeTextStyle) {
  const el = item.element
  return (
    style.type === item.type &&
    style.pkg === (el.getAttribute('package') || '') &&
    style.id === item.id &&
    style.bounds === el.getAttribute('bounds') &&
    style.text === el.getAttribute('text')
  )
}

type Estimate = { px?: number; textColor?: string; backgroundColor?: string }
const hex = (rgb: number) => '#' + rgb.toString(16).padStart(6, '0').toUpperCase()
function rgbAt(data: Uint8ClampedArray, index: number) {
  return (data[index] << 16) | (data[index + 1] << 8) | data[index + 2]
}

function contrast(a: number, b: number) {
  return Math.max(
    Math.abs((a >> 16) - (b >> 16)),
    Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)),
    Math.abs((a & 255) - (b & 255))
  )
}

// Prefer repeated ink pixels over the many intermediate shades on antialiased edges.
export function sampleText(data: Uint8ClampedArray, width: number, height: number) {
  const counts = new Map<number, number>()
  let background = 0,
    peak = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] !== 255) continue
    const rgb = rgbAt(data, i)
    const count = (counts.get(rgb) ?? 0) + 1
    counts.set(rgb, count)
    if (count > peak) {
      background = rgb
      peak = count
    }
  }
  // No dominant surface, e.g. a photo. Don't label arbitrary pixels as text.
  if (peak < width * height * 0.28) return {}
  const backgroundColor = hex(background)
  let foreground: number | undefined,
    score = 0
  for (const [rgb, count] of counts) {
    const delta = contrast(rgb, background)
    if (count < 3 || delta < 18) continue
    const weight = count * delta * delta
    if (weight > score) {
      foreground = rgb
      score = weight
    }
  }
  if (foreground === undefined) return { backgroundColor }
  const inkRows = new Uint32Array(height)
  const tolerance = contrast(foreground, background) * 0.55
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 255 && contrast(rgbAt(data, i), foreground) <= tolerance)
      inkRows[Math.floor(i / 4 / width)]++
  }
  // Pick a text line by ink coverage. Ignore isolated pixels and thin dividers.
  let start = 0,
    coverage = 0,
    best = 0,
    inkHeight = 0
  for (let y = 0; y <= height; y++) {
    if (inkRows[y]) {
      coverage += inkRows[y]
      continue
    }
    const rows = y - start
    if (rows >= 3 && coverage > best && coverage < width * rows * 0.85) {
      best = coverage
      inkHeight = rows
    }
    start = y + 1
    coverage = 0
  }
  return inkHeight ? { backgroundColor, textColor: hex(foreground), inkHeight } : { backgroundColor }
}

export function estimateText(image: HTMLImageElement, box: Box, text: string): Estimate {
  const x = Math.max(0, box.x),
    y = Math.max(0, box.y)
  const w = Math.min(image.naturalWidth, box.x + box.width) - x
  const h = Math.min(image.naturalHeight, box.y + box.height) - y
  if (w <= 0 || h <= 0) return {}
  const scale = Math.min(1, 1280 / w, 512 / h)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return {}
  ctx.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height)
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const { textColor, backgroundColor, inkHeight } = sampleText(data, canvas.width, canvas.height)
  // Glyph heights differ from the font's em size. Calibrate using the actual characters.
  ctx.font = '100px sans-serif'
  const metrics = ctx.measureText(text.trim().slice(0, 256))
  const ink = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent
  const px = inkHeight && ink > 0 ? Math.round((((inkHeight * h) / canvas.height) * 100) / ink) : undefined
  return { textColor, backgroundColor, px }
}
