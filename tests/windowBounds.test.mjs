import assert from 'node:assert/strict'
import test from 'node:test'
import { fitWindowBounds } from '../src/main/windowBounds.ts'

const primary = { x: 0, y: 30, width: 1440, height: 870 }
const left = { x: -1920, y: 0, width: 1920, height: 1080 }

test('restore negative coordinates and use the size of the original display', () => {
  const saved = { x: -1800, y: 80, width: 1600, height: 950 }
  assert.deepEqual(fitWindowBounds(saved, primary, [primary, left]), saved)
})

test('a disconnected monitor falls back to the primary screen without stale coordinates', () => {
  const saved = { x: -1800, y: 80, width: 1600, height: 950 }
  assert.deepEqual(fitWindowBounds(saved, primary, [primary]), { width: 1440, height: 870 })
})

test('keep the title bar and bottom right corner within the changed work area', () => {
  const saved = { x: 450, y: 0, width: 1100, height: 740 }
  assert.deepEqual(fitWindowBounds(saved, primary, [primary]), { x: 340, y: 30, width: 1100, height: 740 })
})

test('legacy size-only data and invalid coordinates still restore the saved size', () => {
  const size = { width: 960, height: 700 }
  assert.deepEqual(fitWindowBounds(size, primary, [primary]), size)
  assert.deepEqual(fitWindowBounds({ ...size, x: 50, y: '40' }, primary, [primary]), size)
})
