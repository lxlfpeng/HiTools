import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspectStorage } from '../src/main/storage.ts'
import { evictions, payloadSize } from '../src/renderer/src/features/stats/retention.ts'
import { settings } from '../src/shared/settings.ts'

test('storage groups cover only this profile and ignore links to saved files', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'hitools-storage-unit-'))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const dir = join(parent, 'profile')
  const outside = join(parent, 'documents')
  await mkdir(outside)
  await writeFile(join(outside, 'keep.md'), 'outside')
  for (const [name, length] of Object.entries({
    'Code Cache/js/file': 12,
    'Cache/data': 3,
    'GPUCache/file': 6,
    'IndexedDB/data': 38,
    'hash-history.sqlite': 9,
    'hash-history.sqlite-wal': 4,
    'performance/id.jsonl': 123,
    'session.json': 5,
    'compression-cache/session': 17,
    '.hitools-apk-123456/base.apk': 6,
    'preferences.json': 7
  })) {
    const path = join(dir, name)
    await mkdir(join(path, '..'), { recursive: true })
    await writeFile(path, Buffer.alloc(length))
  }
  await symlink(outside, join(dir, 'export'), 'junction')
  const report = await inspectStorage(dir)
  assert.deepEqual(report.bytes, {
    runtime: 15,
    database: 38,
    graphics: 6,
    hash: 13,
    session: 5,
    temporary: 23,
    performance: 123,
    other: 7
  })
  assert.equal(report.unsafeRuntime, false)
  await symlink(outside, join(dir, 'Cache', 'link'), 'junction')
  assert.equal((await inspectStorage(dir, true)).unsafeRuntime, true)
  assert.deepEqual((await inspectStorage(dir)).bytes, report.bytes)
  await rm(join(dir, 'Cache', 'link'))
  await link(join(outside, 'keep.md'), join(dir, 'Cache', 'keep.md'))
  assert.equal((await inspectStorage(dir, true)).unsafeRuntime, true)
})
test('cleanup is opt-in, rejects malformed settings and drops only expired or over-budget entries', () => {
  for (const v of [undefined, true, -1, 1, '100', 999999])
    assert.equal(settings({ statsCacheLimit: v }).statsCacheLimit, 0)
  for (const v of [100, 200, 500]) assert.equal(settings({ statsCacheLimit: v }).statsCacheLimit, v)
  const now = Date.now()
  const row = (key, age, bytes) => ({ key, written: now - age * 86400000, bytes })
  assert.deepEqual(
    evictions([row('expired', 30, 1), row('new', 0, 2), row('old', 29, 4), row('middle', 3, 2)], now, 4),
    ['old', 'expired']
  )
  assert.deepEqual(evictions([row('large', 1, 6), row('fits', 2, 3)], now, 3), ['large'])
  assert.equal(payloadSize(new Map([['列', '值']])), Buffer.byteLength('[["列","值"]]'))
})
