import { dimensions, decodePreview, previewPixelLimit } from '../imagePreview'
import { readPhoto, type PhotoInfo } from './metadata'

export interface PhotoResult {
  info?: PhotoInfo
  preview?: ImageBitmap
  error?: string
}

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const data = await file.arrayBuffer()
    const info = await readPhoto(data)
    // EXIF can omit dimensions (notably VP8 and VP8L), or describe an older crop.
    let preview: ImageBitmap | undefined
    try {
      const size = await dimensions(data)
      info.width = size.width
      info.height = size.height
      if (size.width * size.height <= previewPixelLimit)
        preview = (await decodePreview(file, data, size, 1280)).transferToImageBitmap()
    } catch {
      // Unknown sizes and unsupported codecs can still provide useful metadata.
      if (!Object.keys(info.tags).length && !(info.width && info.height)) throw Error()
    }
    self.postMessage({ info, preview }, { transfer: preview ? [preview] : [] })
  } catch {
    self.postMessage({ error: '无法读取图片，请确认文件格式受支持且内容完整。' })
  }
}
