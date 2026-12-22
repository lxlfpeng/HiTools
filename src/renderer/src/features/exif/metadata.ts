import { createReader } from 'exifreader/core'
import { avif, heic, jpeg, png, tiff, webp } from 'exifreader/formats'
import { exif, gps } from 'exifreader/groups'

const reader = createReader({ formats: [jpeg, heic, png, webp, avif, tiff], groups: [exif, gps] })

export type Fields = Record<string, string>
export interface PhotoInfo {
  format: string
  width?: number
  height?: number
  device: Fields
  exposure: Fields
  location: Fields
  coordinates?: string
  tags: Fields
}

function fields(entries: Record<string, string | undefined>): Fields {
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => value)) as Fields
}

function timestamp(time?: string, offset?: string) {
  // Keep the camera's local time, even when the computer is in another time zone.
  if (!time) return
  return [time.replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3'), offset].filter(Boolean).join(' ')
}

export async function readPhoto(data: ArrayBuffer): Promise<PhotoInfo> {
  const result = await reader.load(data)
  const { file, png: pngTags, riff, exif: metadata, gps: position } = result
  const format = file?.FileType?.description
  if (!format) throw Error('无法识别图片格式')

  const tags: Fields = {}
  for (const [name, tag] of Object.entries(metadata ?? {})) {
    if (name.endsWith('IFD Pointer') || ['MakerNote', 'Padding', 'PrintImageMatching'].includes(name))
      continue
    if (!tag || typeof tag !== 'object' || !('description' in tag)) continue
    const value = String(tag.description ?? '').trim()
    if (value) tags[name] = value.length > 1024 ? value.slice(0, 1024) + '…' : value
  }

  const { Latitude: lat, Longitude: lon, Altitude: altitude } = position ?? {}
  const latitude = lat !== undefined && Math.abs(lat) <= 90 ? lat.toFixed(6) : undefined
  const longitude = lon !== undefined && Math.abs(lon) <= 180 ? lon.toFixed(6) : undefined
  return {
    format,
    width:
      file['Image Width']?.value ??
      pngTags?.['Image Width']?.value ??
      riff?.ImageWidth?.value ??
      metadata?.ImageWidth?.value ??
      metadata?.PixelXDimension?.value,
    height:
      file['Image Height']?.value ??
      pngTags?.['Image Height']?.value ??
      riff?.ImageHeight?.value ??
      metadata?.ImageLength?.value ??
      metadata?.PixelYDimension?.value,
    device: fields({
      拍摄时间: timestamp(tags.DateTimeOriginal, tags.OffsetTimeOriginal),
      设备厂商: tags.Make,
      设备型号: tags.Model,
      镜头型号: tags.LensModel,
      软件: tags.Software,
      数字化时间: timestamp(tags.DateTimeDigitized, tags.OffsetTimeDigitized),
      修改时间: timestamp(tags.DateTime, tags.OffsetTime)
    }),
    exposure: fields({
      光圈: tags.FNumber,
      快门速度: tags.ExposureTime && tags.ExposureTime + ' s',
      感光度: tags.ISOSpeedRatings || tags.ISOSpeed,
      焦距: tags.FocalLength,
      '等效焦距 (35 mm)': tags.FocalLengthIn35mmFilm,
      曝光补偿: tags.ExposureBiasValue,
      白平衡:
        tags.WhiteBalance && (['自动', '手动'][Number(metadata?.WhiteBalance?.value)] ?? tags.WhiteBalance),
      闪光灯:
        typeof metadata?.Flash?.value === 'number'
          ? metadata.Flash.value & 1
            ? '已闪光'
            : '未闪光'
          : undefined
    }),
    location: fields({
      纬度: latitude,
      经度: longitude,
      海拔:
        altitude !== undefined && Number.isFinite(altitude) ? Number(altitude.toFixed(2)) + ' m' : undefined,
      坐标基准: tags.GPSMapDatum
    }),
    coordinates: latitude && longitude ? latitude + ', ' + longitude : undefined,
    tags
  }
}
