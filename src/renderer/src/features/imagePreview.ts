import { createReader } from 'exifreader/core'
import { webp } from 'exifreader/formats'
import { Orientation } from 'exifreader/tags/exif'
import { imageSize } from 'image-size'

const webpReader = createReader({ formats: [webp], tags: [Orientation] })
export const previewPixelLimit = 64_000_000

// Probe the encoded dimensions before asking Chromium to allocate a bitmap.
export async function dimensions(data: ArrayBuffer) {
  const size = imageSize(new Uint8Array(data))
  if (!(size.width > 0 && size.height > 0)) throw Error('图片尺寸无效')
  // WebP stores the orientation separately from its VP8X canvas dimensions.
  if (size.type === 'webp' && size.width * size.height <= previewPixelLimit) {
    const tags = await webpReader.load(data).catch(() => undefined)
    size.orientation = tags?.exif?.Orientation?.value
  }
  return size
}

// Chromium can ignore WebP EXIF (depending on the encoder's EXIF prefix).
// Hide the tag in the worker's private decode buffer so it is applied once.
function withoutWebpExif(data: ArrayBuffer) {
  const view = new DataView(data)
  for (let at = 12; at + 8 <= data.byteLength;) {
    const length = view.getUint32(at + 4, true)
    if (view.getUint32(at) === 0x45584946) {
      // EXIF
      view.setUint32(at, 0x4a554e4b) // JUNK
      break
    }
    at += 8 + length + (length & 1)
  }
  return new Blob([data], { type: 'image/webp' })
}

function orient(ctx: OffscreenCanvasRenderingContext2D, orientation: number, w: number, h: number) {
  switch (orientation) {
    case 2:
      ctx.setTransform(-1, 0, 0, 1, w, 0)
      break
    case 3:
      ctx.setTransform(-1, 0, 0, -1, w, h)
      break
    case 4:
      ctx.setTransform(1, 0, 0, -1, 0, h)
      break
    case 5:
      ctx.setTransform(0, 1, 1, 0, 0, 0)
      break
    case 6:
      ctx.setTransform(0, 1, -1, 0, w, 0)
      break
    case 7:
      ctx.setTransform(0, -1, -1, 0, w, h)
      break
    case 8:
      ctx.setTransform(0, -1, 1, 0, 0, h)
      break
  }
}

// Rasterize before transferring the bitmap. bitmaprenderer alone can display
// the encoded pixels without honoring their orientation metadata.
export async function decodePreview(
  file: Blob,
  data: ArrayBuffer,
  size: { width: number; height: number; orientation?: number; type?: string },
  max: number,
  white = false
) {
  const { width, height, orientation = 1 } = size
  if (width * height > previewPixelLimit) throw Error('图片超过 6400 万像素')
  const manual = size.type === 'webp' && orientation >= 2 && orientation <= 8
  const swap = orientation >= 5 && orientation <= 8
  const scale = Math.min(1, max / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const options =
    scale === 1
      ? {}
      : {
          resizeWidth: swap && !manual ? h : w,
          resizeHeight: swap && !manual ? w : h
        }
  const image = await createImageBitmap(manual ? withoutWebpExif(data) : file, options)
  try {
    const canvas = new OffscreenCanvas(swap ? h : w, swap ? w : h)
    const ctx = canvas.getContext('2d', { willReadFrequently: white })!
    if (white) {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    if (manual) orient(ctx, orientation, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0)
    return canvas
  } finally {
    image.close()
  }
}
