import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sampleText } from '../src/renderer/src/features/adb/textStyle.ts'

test('text sampling distinguishes dark ink on a bright background from antialiasing', () => {
  const pixels = new Uint8ClampedArray(20 * 12 * 4)
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 20; x++) {
      const ink = y >= 3 && y < 10 && x >= 5 && x < 11
      const c = ink ? (x < 7 ? 0 : 120) : 255
      pixels.set([c, c, 0, 255], 4 * (y * 20 + x))
    }
  assert.deepEqual(sampleText(pixels, 20, 12), {
    backgroundColor: '#FFFF00',
    textColor: '#000000',
    inkHeight: 7
  })
})
test('no invented text on blank, transparent or complex surfaces', () => {
  const empty = new Uint8ClampedArray(400)
  assert.deepEqual(sampleText(empty, 10, 10), {})
  assert.deepEqual(sampleText(empty.fill(255), 10, 10), { backgroundColor: '#FFFFFF' })
  for (let i = 0; i < 100; i++) empty[4 * i] = i
  assert.deepEqual(sampleText(empty, 10, 10), {})
})
