import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { HashHistory, textSource } from '../src/main/hashHistory.ts'
import { historyPageSize } from '../src/shared/hash.ts'

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hitools-hash-'))
  const history = new HashHistory(dir)
  t.after(async () => {
    history.close()
    await rm(dir, { recursive: true, force: true })
  })
  return { dir, history }
}
const digests = { name: '', bytes: 7, values: { MD5: 'a', 'SHA-1': 'b', 'SHA-256': 'c', 'SHA-512': 'd' } }
test('history stores only the first 120 Unicode characters, including whitespace, across restarts', async (t) => {
  const { dir, history } = await setup(t)
  const preview = ' \n' + '中'.repeat(117) + '🌿'
  assert.deepEqual(textSource(preview), { kind: 'text', preview, truncated: false })
  history.add(digests, textSource(preview + 'private-tail'))
  history.close()
  const reopened = new HashHistory(dir)
  try {
    const { rows } = await reopened.list('text', 0)
    assert.equal(rows[0].preview, preview)
    assert.equal(rows[0].truncated, true)
    assert.deepEqual(rows[0].values, digests.values)
    assert.ok(!(await readFile(join(dir, 'hash-history.sqlite'))).includes('private-tail'))
    reopened.remove({ action: 'delete', id: rows[0].id })
    assert.equal((await reopened.list('all', 0)).total, 0)
  } finally {
    reopened.close()
  }
})
test('history reports missing and changed files and leaves original files untouched', async (t) => {
  const { dir, history } = await setup(t)
  const path = join(dir, '样本.txt')
  await writeFile(path, 'example')
  history.add(digests, { kind: 'file', path, modified: (await stat(path)).mtimeMs })
  const first = async () => (await history.list('file', 0)).rows[0]
  assert.equal((await first()).status, 'available')
  await rename(path, path + '.moved')
  assert.equal((await first()).status, 'missing')
  assert.deepEqual((await first()).values, digests.values)
  await writeFile(path, 'new')
  assert.equal((await first()).status, 'changed')
  history.add(digests, textSource('example'))
  history.remove({ action: 'clear', filter: 'text' })
  assert.equal((await history.list('all', 0)).total, 1)
  history.remove({ action: 'clear', filter: 'all' })
  assert.equal((await history.list('all', 0)).total, 0)
  assert.equal(await readFile(path, 'utf8'), 'new')
  assert.equal(await readFile(path + '.moved', 'utf8'), 'example')
})
test('history pages newest first, adjusts the last page after deletion and rejects invalid commands', async (t) => {
  const { history } = await setup(t)
  for (let i = 0; i <= historyPageSize; i++) history.add(digests, textSource(String(i)))
  const first = await history.list('all', 0)
  assert.equal(first.rows.length, historyPageSize)
  assert.equal(first.rows[0].preview, String(historyPageSize))
  const last = await history.list('all', 1)
  assert.equal(last.rows[0].preview, '0')
  history.remove({ action: 'delete', id: last.rows[0].id })
  assert.equal((await history.list('all', 1)).page, 0)
  assert.throws(() => history.remove({ action: 'clear', filter: 'bad' }))
  assert.throws(() => history.remove({ action: 'delete', id: '1 OR 1' }))
  assert.throws(() => history.remove({ action: 'unknown' }))
  assert.equal((await history.list('all', 0)).total, historyPageSize)
})

test('text history preserves embedded NULs', async (t) => {
  const { history } = await setup(t)
  history.add(digests, textSource('abc\0def'))
  assert.equal((await history.list('text', 0)).rows[0].preview, 'abc\0def')
})

test('auto hashes replace only their own ongoing edit, never manual or deleted records', async (t) => {
  const { history } = await setup(t)
  const previews = async () => (await history.list('text', 0)).rows.map((r) => r.preview)
  history.add(digests, textSource('a'), 'first')
  history.add({ ...digests, bytes: 2 }, textSource('ab'), 'first')
  assert.deepEqual(await previews(), ['ab'])
  const {
    rows: [row]
  } = await history.list('text', 0)
  assert.equal(row.bytes, 2)
  history.remove({ action: 'delete', id: row.id })
  assert.deepEqual(await previews(), [])
  history.add(digests, textSource('next'), 'first')
  assert.ok((await history.list('text', 0)).rows[0].id > row.id)
  history.add(digests, textSource('manual'))
  history.add(digests, textSource('edit'), 'first')
  history.add(digests, textSource('new'), 'second')
  assert.deepEqual(await previews(), ['new', 'edit', 'manual', 'next'])
})
