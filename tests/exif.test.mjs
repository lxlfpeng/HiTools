import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readPhoto } from '../src/renderer/src/features/exif/metadata.ts'

const read = async (path) => new Uint8Array(await readFile(new URL(path, import.meta.url))).buffer

test('EXIF keeps the shooting time and offset separate from the modification date', async () => {
  const info = await readPhoto(await read('./fixtures/exif.jpg'))
  assert.equal(info.format, 'JPEG')
  assert.deepEqual([info.width, info.height], [320, 200])
  assert.deepEqual(info.device, {
    拍摄时间: '2025-08-09 16:23:45 +08:00',
    设备厂商: 'HiTools',
    设备型号: 'Test Camera',
    镜头型号: 'Test Lens',
    修改时间: '2026-06-01 10:11:12'
  })
  assert.deepEqual(info.exposure, { 光圈: 'f/1.8', 快门速度: '1/125 s', 感光度: '100', 焦距: '6.1 mm' })
  assert.equal(info.tags.DateTimeOriginal, '2025:08:09 16:23:45')
})

test('EXIF GPS preserves southern and western coordinates and altitude below sea level', async () => {
  const info = await readPhoto(await read('./fixtures/exif.jpg'))
  assert.equal(info.coordinates, '-33.500000, -70.258333')
  assert.equal(info.location.海拔, '-12.5 m')
})

test('a PNG without EXIF retains its dimensions and does not invent photo data', async () => {
  const info = await readPhoto(await read('../src/renderer/src/assets/hitools.png'))
  assert.equal(info.format, 'PNG')
  assert.deepEqual([info.width, info.height], [512, 512])
  assert.deepEqual(info.tags, {})
  assert.deepEqual(info.device, {})
  assert.equal(info.coordinates, undefined)
})

test('reject non-image bytes', async () => {
  await assert.rejects(readPhoto(new TextEncoder().encode('not a photo').buffer))
})
