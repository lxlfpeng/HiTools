import test from 'node:test'
import assert from 'node:assert/strict'
import { settings, addRecent } from '../src/shared/settings.ts'

test('malformed settings use safe defaults and extra fields are discarded', () => {
  const initial = settings(null)
  assert.equal(initial.theme, 'system')
  assert.deepEqual(settings({ theme: 'red', compact: 1, payload: 'secret' }), initial)
  assert.deepEqual(settings({ recent: ['json', 'json', '../../x', 9, 'jwt'] }).recent, ['json', 'jwt'])
})

test('palettes are independent of appearance mode and older profiles stay classic blue', () => {
  for (const theme of ['light', 'dark', 'system']) {
    const defaults = settings({ theme })
    assert.equal(defaults.palette, 'blue')
    for (const palette of ['blue', 'green', 'purple', 'orange', 'cyan']) {
      assert.deepEqual(settings({ theme, palette }), { ...defaults, palette })
    }
    for (const palette of ['red', 'graphite', '__proto__', null, ['green']]) {
      assert.deepEqual(settings({ theme, palette }), defaults)
    }
  }
})

test('legacy favorites are discarded without affecting other preferences', () => {
  const prefs = { layout: 'list', folded: ['dev'], recent: ['json'] }
  assert.deepEqual(settings({ ...prefs, favorites: ['jwt'] }), settings(prefs))
  assert.ok(!('favorites' in settings()))
})
test('recent IDs are unique, newest first, and erased if disabled', () => {
  assert.deepEqual(addRecent(['jwt', 'text', 'json'], 'text'), ['text', 'jwt', 'json'])
  assert.deepEqual(settings({ trackRecent: false, recent: ['json'] }).recent, [])
  assert.equal(
    addRecent(
      Array.from({ length: 15 }, (_, i) => String(i)),
      'json'
    ).length,
    10
  )
})

test('sidebar groups start expanded and accept only unique group IDs', () => {
  assert.deepEqual(settings({}).folded, [])
  assert.deepEqual(settings({ folded: ['data', 'dev', 'data', 3, '../bad'] }).folded, ['data', 'dev'])
})
