export type Matrix = boolean[][]
export const levels = { L: '低 (7%)', M: '中 (15%)', Q: '较高 (25%)', H: '高 (30%)' }
export type Level = keyof typeof levels
export const maxLength = 7089
export const tooLong = '内容过长，请缩短文本'
export const defaults = { foreground: '#000000', background: '#ffffff', margin: true }
export type Appearance = typeof defaults

export function drawQr(
  ctx: CanvasRenderingContext2D,
  modules: Matrix,
  size: number,
  style: Appearance = defaults
) {
  const unit = size / (modules.length + (style.margin ? 8 : 0))
  if (unit < 1) throw Error('图片尺寸过小')
  // Keep uniform integer modules with a quiet zone. With no margin, snap each edge to the pixel grid.
  const step = style.margin ? Math.floor(unit) : unit
  const offset = style.margin ? Math.floor((size - step * modules.length) / 2) : 0
  const edge = (index: number) => offset + Math.round(index * step)
  ctx.fillStyle = style.background
  ctx.fillRect(0, 0, size, size)
  ctx.fillStyle = style.foreground
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) ctx.fillRect(edge(x), edge(y), edge(x + 1) - edge(x), edge(y + 1) - edge(y))
    })
  )
}

export function qrSvg(modules: Matrix, size: number, style: Appearance) {
  const pad = style.margin ? 4 : 0
  const side = modules.length + 2 * pad
  let path = ''
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) path += `M${x + pad} ${y + pad}h1v1h-1z`
    })
  )
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="${style.background}"/><path fill="${style.foreground}" d="${path}"/></svg>`
}

export function qrPng(modules: Matrix, size: number, style: Appearance) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  drawQr(canvas.getContext('2d')!, modules, size, style)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(Error('无法编码 PNG 图片'))
    }, 'image/png')
  )
}
