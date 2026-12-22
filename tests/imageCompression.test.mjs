import { crc32 } from 'node:zlib'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publish } from '../src/main/compression/publish.ts'
import { readFile, mkdtemp, writeFile, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { encode } from '../src/main/compression/encode.ts'
import { defaults } from '../src/shared/compression.ts'
import sharp from 'sharp'

const rgba = (image) => sharp(image).ensureAlpha().raw().toBuffer()
const pixels = Buffer.from(
  Array.from({ length: 128 * 128 * 4 }, (_, i) => {
    const n = i >> 2
    return [n % 128, n >> 7, 199, (n % 128) * 2][i % 4]
  })
)
const sample = () =>
  sharp(pixels, { raw: { width: 128, height: 128, channels: 4 } })
    .png({ compressionLevel: 0 })
    .toBuffer()
test('PNG keeps exact RGBA including hidden colour and skips an already optimized result', async () => {
  const input = await sample()
  const result = await encode(input, 'sample.png', defaults)
  assert.ok(result.data.length < input.length)
  assert.deepEqual(await rgba(result.data), pixels)
  assert.equal((await encode(result.data, 'optimized.png', defaults)).data, undefined)
  const icon = await readFile('src/renderer/src/assets/hitools.png')
  const out = await encode(icon, 'icon.png', defaults)
  if (out.data) assert.deepEqual(await rgba(out.data), await rgba(icon))
})
test('palette mode picks the smaller candidate and preserves transparency', async () => {
  const input = await sample()
  const out = await encode(input, 'a.png', { ...defaults, palette: true })
  const lossless = await encode(input, 'a.png', defaults)
  assert.ok(out.data.length <= lossless.data.length)
  assert.ok((await sharp(out.data).metadata()).hasAlpha)
})
test('JPEG rotates once and drops GPS, WebP keeps alpha', async () => {
  const jpeg = await sharp('tests/fixtures/exif.jpg')
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 100 })
    .toBuffer()
  const out = await encode(jpeg, 'a.jpg', defaults)
  assert.equal(out.width, 200)
  assert.equal(out.height, 320)
  assert.ok(out.data)
  assert.equal((await sharp(out.data).metadata()).exif, undefined)
  const webp = await sharp(await sample())
    .withMetadata()
    .webp({ lossless: true })
    .toBuffer()
  const w = await encode(webp, 'a.webp', defaults)
  assert.equal(w.format, 'webp')
  assert.ok((await sharp(w.data).metadata()).hasAlpha)
})
test('protect NinePatch, APNG, animated WebP, high bit depth and malformed inputs', async () => {
  const input = await sample()
  await assert.rejects(encode(input, 'a.9.png', defaults), /九宫格|NinePatch|\.9\.png/)
  const apng = Buffer.concat([
    input.subarray(0, 33),
    Buffer.from('000000086163544c', 'hex'),
    input.subarray(33)
  ])
  await assert.rejects(encode(apng, 'a.png', defaults), /动画/)
  const webp = await sharp(input).webp().toBuffer()
  webp[20] |= 2
  await assert.rejects(encode(webp, 'a.webp', defaults), /动画/)
  const deep = await sharp(input).toColourspace('rgb16').png().toBuffer()
  await assert.rejects(encode(deep, 'a.png', defaults), /16/)
  await assert.rejects(encode(Buffer.from('bad'), 'broken.jpg', defaults))
})

test('concurrent exports preserve existing files and clean up staging after failure', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'compression-export-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const src = join(dir, 'input.png'),
    dest = join(dir, 'result.png')
  await writeFile(src, 'compressed')
  await writeFile(dest, 'original')
  const paths = await Promise.all([publish(src, dest), publish(src, dest)])
  assert.equal(new Set(paths).size, 2)
  assert.equal(await readFile(dest, 'utf8'), 'original')
  for (const path of paths) assert.equal(await readFile(path, 'utf8'), 'compressed')
  await assert.rejects(publish(join(dir, 'absent'), dest))
  assert.equal((await readdir(dir)).length, 4)
})
test('PNG with sRGB or Display P3 retains the profile and underlying RGBA without EXIF', async () => {
  for (const profile of ['srgb', 'p3']) {
    const image = await sharp(await sample())
      .withIccProfile(profile)
      .withExif({ IFD0: { Artist: 'HiTools' } })
      .png({ compressionLevel: 0 })
      .toBuffer()
    const { data } = await encode(image, 'screen.png', defaults)
    assert.ok(data)
    const out = await sharp(data).metadata()
    assert.deepEqual(out.icc, (await sharp(image).metadata()).icc)
    assert.equal(out.exif, undefined)
    const raw = (buf) => sharp(buf, { ignoreIcc: true }).ensureAlpha().raw().toBuffer()
    assert.deepEqual(await raw(data), await raw(image))
  }
})

test('skip non-sRGB PNG primaries without an ICC profile', async () => {
  const input = await sample()
  const chunk = Buffer.alloc(44)
  chunk.writeUInt32BE(32)
  chunk.write('cHRM', 4)
  const p3 = [31270, 32900, 68000, 32000, 26500, 69000, 15000, 6000]
  p3.forEach((value, index) => chunk.writeUInt32BE(value, 8 + 4 * index))
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 40)), 40)
  const image = Buffer.concat([input.subarray(0, 33), chunk, input.subarray(33)])
  await assert.rejects(encode(image, 'special.png', defaults), /色彩/)
})

test('export on a volume without hard links still reserves names exclusively', async (t) => {
  const fs = await import('node:fs')
  const { syncBuiltinESMExports } = await import('node:module')
  const mock = t.mock.method(fs.promises, 'link', async () => {
    throw Object.assign(Error('unsupported'), { code: 'ENOTSUP' })
  })
  syncBuiltinESMExports()
  t.after(() => {
    mock.mock.restore()
    syncBuiltinESMExports()
  })
  const dir = await mkdtemp(join(tmpdir(), 'hitools-exfat-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'original.png')
  await writeFile(file, 'original')
  const path = await publish(file, file)
  assert.notEqual(path, file)
  assert.equal(await readFile(path, 'utf8'), 'original')
  assert.equal((await readdir(dir)).length, 2)
})
