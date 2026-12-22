import { dimensions, decodePreview, previewPixelLimit } from '../imagePreview'
import {
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  QRCodeReader,
  RGBLuminanceSource
} from '@zxing/library'

function readCode({ data, width, height }: ImageData) {
  // ZXing weights red and blue equally, so RGBA and BGRA give the same luminance.
  const source = new RGBLuminanceSource(new Int32Array(data.buffer), width, height)
  const reader = new QRCodeReader()
  for (const input of [source, source.invert()]) {
    const bitmap = new BinaryBitmap(new HybridBinarizer(input))
    // Locate codes in photos first, then try a tightly cropped, axis-aligned QR.
    for (const hint of [DecodeHintType.TRY_HARDER, DecodeHintType.PURE_BARCODE]) {
      try {
        return reader.decode(bitmap, new Map([[hint, true]])).getText()
      } catch {
        // A failed detection is expected for the other polarity or layout.
      }
    }
  }
}

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const data = await file.arrayBuffer()
    const size = await dimensions(data)
    if (!['png', 'jpg', 'webp'].includes(size.type ?? '')) throw Error()
    if (size.width * size.height > previewPixelLimit) {
      self.postMessage({ error: '图片超过 6400 万像素，请裁剪后重试' })
      return
    }
    const canvas = await decodePreview(file, data, size, 2048, true)
    const { width, height } = canvas
    let text = readCode(canvas.getContext('2d')!.getImageData(0, 0, width, height))
    if (!text && size.orientation && size.orientation >= 5 && size.orientation <= 8) {
      // Some QR layouts fail detection at a quarter turn. Retry on the
      // already bounded pixels, leaving the displayed orientation unchanged.
      const ctx = new OffscreenCanvas(height, width).getContext('2d')!
      ctx.setTransform(0, -1, 1, 0, 0, width)
      ctx.drawImage(canvas, 0, 0)
      text = readCode(ctx.getImageData(0, 0, height, width))
    }
    const preview = canvas.transferToImageBitmap()
    self.postMessage({ text, preview }, { transfer: [preview] })
  } catch {
    self.postMessage({ error: '无法读取图片，请选择有效的 PNG、JPEG 或 WebP 图片' })
  }
}
