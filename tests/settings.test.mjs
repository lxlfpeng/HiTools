import test from 'node:test'
import assert from 'node:assert/strict'
import { settings, addRecent } from '../src/shared/settings.ts'

test('malformed settings use safe defaults and extra fields are discarded', () => {
  const initial = settings(null)
  assert.equal(initial.theme, 'system')
  assert.deepEqual(settings({ theme: 'red', compact: 1, favorites: 'bad', payload: 'secret' }), initial)
  assert.deepEqual(settings({ favorites: ['json', 'json', '../../x', 9, 'jwt'] }).favorites, ['json', 'jwt'])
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
