export type Matrix = boolean[][]
export const levels = { L: '低', M: '中', Q: '较高', H: '高' }
export type Level = keyof typeof levels
export const maxLength = 7089
export const tooLong = '内容过长，请缩短文本'

export function drawQr(ctx: CanvasRenderingContext2D, modules: Matrix, size: number) {
  // Four white modules on every side, plus any pixels left after integer scaling.
  const unit = Math.floor(size / (modules.length + 8))
  if (unit < 1) throw Error('图片尺寸过小')
  const offset = Math.floor((size - unit * modules.length) / 2)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, size, size)
  ctx.fillStyle = '#000'
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) ctx.fillRect(offset + x * unit, offset + y * unit, unit, unit)
    })
  )
}

export function qrPng(modules: Matrix, size: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  drawQr(canvas.getContext('2d')!, modules, size)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(Error('无法编码 PNG 图片'))
    }, 'image/png')
  )
}
