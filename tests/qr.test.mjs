import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeQr } from '../src/renderer/src/features/qr/encode.ts'
import { drawQr } from '../src/renderer/src/features/qr/image.ts'
import { decodeQr } from './qrDecode.mjs'

function image(modules, size, style) {
  const pixels = new Uint8ClampedArray(size * size)
  const ctx = {
    fillStyle: '',
    fillRect(x, y, w, h) {
      assert.ok([x, y, w, h].every(Number.isInteger))
      const value = parseInt(this.fillStyle.slice(1, 3), 16)
      for (let i = y; i < y + h; i++) pixels.fill(value, i * size + x, i * size + x + w)
    }
  }
  drawQr(ctx, modules, size, style)
  return pixels
}

test('QR preserves exact UTF-8 content and the chosen correction level at each output size', () => {
  const text = '  https://example.org/?q=你好&n=1\nHiTools 🌿  '
  for (const level of ['L', 'M', 'Q', 'H']) {
    const modules = encodeQr(text, level)
    for (const size of [256, 512, 1024]) {
      assert.deepEqual(decodeQr(image(modules, size), size), { text, level })
    }
  }
})

test('QR keeps a four-module quiet zone and centers integer pixels', () => {
  const matrix = encodeQr('abc', 'M')
  assert.equal(matrix.length, 21)
  for (const size of [290, 299]) {
    const pixels = image(matrix, size)
    const edge = 40 + Math.floor((size - 290) / 2)
    assert.equal(pixels[edge * size + edge], 0)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        if (x < edge || y < edge || x >= edge + 210 || y >= edge + 210)
          assert.equal(pixels[y * size + x], 255)
      }
  }
  assert.throws(() => image(matrix, 28), /尺寸/)
})

test('QR keeps all data or reports capacity errors, including version 40-L', () => {
  assert.throws(() => encodeQr('', 'M'), /请输入/)
  assert.throws(() => encodeQr('1'.repeat(7090), 'L'), /过长/)
  const full = '1'.repeat(7089)
  assert.equal(decodeQr(image(encodeQr(full, 'L'), 256), 256).text, full)
  const text = '中'.repeat(600)
  assert.equal(decodeQr(image(encodeQr(text, 'L'), 512), 512).text, text)
  assert.throws(() => encodeQr(text, 'H'), /降低纠错等级/)
  assert.throws(() => encodeQr('中'.repeat(1000), 'L'), /请缩短文本$/)
})

test('QR without margins fills the requested pixel grid, including uneven module sizes', () => {
  const pixels = image(encodeQr('HiTools', 'M'), 128, {
    foreground: '#123456',
    background: '#fafafa',
    margin: false
  })
  assert.equal(pixels[0], 0x12)
  assert.equal(pixels[127], 0x12)
  assert.equal(pixels[127 * 128], 0x12)
  assert.equal(pixels[7 * 128 + 7], 0xfa)
})
