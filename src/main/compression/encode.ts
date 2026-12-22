import sharp from 'sharp'
import type { CompressionSettings, ImageInfo, Format } from '../../shared/compression.ts'
import { photoSizeLimit, photoTooLarge } from '../../shared/photo.ts'

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')
export function identify(input: Buffer): Format {
  if (input.subarray(0, 8).equals(pngSignature)) return 'png'
  if (input[0] === 255 && input[1] === 216 && input[2] === 255) return 'jpeg'
  if (input.toString('ascii', 0, 4) === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  throw Error('仅支持静态 PNG、JPEG 和 WebP')
}

// Inspect chunks rather than searching for strings inside compressed pixel data.
function checkPng(input: Buffer) {
  const srgb = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000]
  let embedded = false,
    custom = false
  for (let at = 8; at + 12 <= input.length;) {
    const length = input.readUInt32BE(at)
    const type = input.toString('ascii', at + 4, at + 8)
    if (type === 'acTL') throw Error('暂不支持动画 PNG')
    if (type === 'npTc') throw Error('跳过 Android .9.png')
    if (type === 'IHDR' && input[at + 16] === 16) throw Error('跳过 16 位 PNG，避免损失精度')
    if (at + length + 12 > input.length) throw Error('PNG 文件不完整')
    if (type === 'sRGB' || type === 'iCCP') embedded = true
    if (type === 'cICP') throw Error('跳过特殊色彩配置的 PNG')
    if (type === 'cHRM' && (length !== 32 || srgb.some((v, i) => input.readUInt32BE(at + 8 + 4 * i) !== v)))
      custom = true
    if (type === 'gAMA' && (length !== 4 || Math.abs(input.readUInt32BE(at + 8) - 45455) > 10)) custom = true
    if (type === 'IEND') {
      if (custom && !embedded) throw Error('跳过特殊色彩配置的 PNG')
      return
    }
    at += length + 12
  }
  throw Error('PNG 文件不完整')
}

const options = { limitInputPixels: 64_000_000, failOn: 'warning' as const }
function open(input: Buffer) {
  return sharp(input, options).autoOrient()
}
async function png(input: Buffer, settings: CompressionSettings, profile?: Buffer) {
  let data: Buffer | undefined
  let mode = '无损优化'
  for (const adaptiveFiltering of [false, true]) {
    const candidate = await open(input)
      .keepIccProfile()
      .png({ compressionLevel: 9, adaptiveFiltering, palette: false })
      .toBuffer()
    if (candidate.length < (data ?? input).length) data = candidate
  }
  if (data) {
    const rgba = (image: Buffer) =>
      sharp(image, { ...options, ignoreIcc: true })
        .autoOrient()
        .ensureAlpha()
        .raw()
        .toBuffer()
    const source = await rgba(input)
    if (!source.equals(await rgba(data))) throw Error('像素校验未通过，已跳过')
  }
  if (settings.palette) {
    const reduced = await open(input)
      .keepIccProfile()
      .png({ palette: true, quality: settings.pngQuality, colours: 256, compressionLevel: 9 })
      .toBuffer()
    if (reduced.length < (data ?? input).length) {
      data = reduced
      mode = '减色压缩'
    }
  }
  if (data && profile && !profile.equals((await sharp(data).metadata()).icc ?? Buffer.alloc(0)))
    throw Error('无法保留色彩配置，已跳过')
  return { data, mode }
}

export async function encode(
  input: Buffer,
  name: string,
  settings: CompressionSettings
): Promise<ImageInfo & { data?: Buffer }> {
  if (input.length > photoSizeLimit) throw Error(photoTooLarge)
  if (/\.9\.png$/i.test(name)) throw Error('跳过 Android .9.png')
  const format = identify(input)
  if (format === 'png') checkPng(input)
  if (format === 'webp' && input.toString('ascii', 12, 16) === 'VP8X' && input[20] & 2)
    throw Error('暂不支持动画 WebP')
  const meta = await sharp(input, options).metadata()
  if ((meta.pages ?? 1) > 1) throw Error('暂不支持动画或多页图片')
  const { width, height } = meta.autoOrient
  const info = { format, width, height, orientation: meta.orientation }
  if (format === 'png') return { ...info, ...(await png(input, settings, meta.icc)) }
  const jpeg = format === 'jpeg'
  const data = jpeg
    ? await open(input).jpeg({ quality: settings.jpegQuality, mozjpeg: true }).toBuffer()
    : await open(input)
        .keepIccProfile()
        .webp({ lossless: settings.webpLossless, quality: settings.webpQuality })
        .toBuffer()
  const mode = jpeg
    ? '质量 ' + settings.jpegQuality
    : settings.webpLossless
      ? '无损优化'
      : '质量 ' + settings.webpQuality
  return { ...info, mode, data: data.length < input.length ? data : undefined }
}
