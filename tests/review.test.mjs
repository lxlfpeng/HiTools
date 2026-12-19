import * as time from '../src/renderer/src/features/timeOps.ts'
import * as jwt from '../src/renderer/src/features/jwtTime.ts'
import * as file from '../src/main/atomic.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as json from '../src/renderer/src/features/formatJson.ts'
import * as text from '../src/renderer/src/features/textOps.ts'
import { mkdtemp, readFile, writeFile, rm, stat, symlink, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('escaped character also matching raw digits only counts once', () => {
  const { root, text } = json.transform(String.raw`{"test":"\u0031"}`, 'preview')
  assert.equal(json.searchJson(text, root, '1', false, '全部').length, 1)
})
test('search retains a single page even for a million hits', () => {
  assert.ok(json.searchPage)
  const data = 'a'.repeat(1e6)
  const results = json.searchPage(data, null, 'a', false, '全部', 999999)
  assert.equal(results.total, 1e6)
  assert.ok(results.page.length <= 4096)
  assert.equal(results.page.at(-1).from, 999999)
})
test('line processing retains Windows newlines and counts CRLF only once', () => {
  assert.equal(text.processText('one\r\ntwo\r\none\r\n', 1, 0), 'one\r\ntwo\r\n')
  assert.equal(text.processText('one\r\ntwo\r\n', 1, 4), 'one\r\ntwo\r\n')
  assert.equal(text.stats('ab\r\n中\r🌙').lines, 3)
})
test('atomic replacement preserves target mode, follows symlinks and cleans up failed writes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'atomic-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dest = join(dir, 'data'),
    link = join(dir, 'link')
  await writeFile(dest, 'old', { mode: 0o640 })
  await symlink(dest, link)
  await assert.rejects(
    file.atomicWrite(link, async (fd) => {
      await fd.writeFile('partial')
      throw Error('write failure')
    }),
    /write failure/
  )
  assert.equal(await readFile(dest, 'utf8'), 'old')
  assert.deepEqual((await readdir(dir)).sort(), ['data', 'link'])
  await file.atomicWrite(link, (fd) => fd.writeFile('new'))
  assert.equal(await readFile(dest, 'utf8'), 'new')
  if (process.platform !== 'win32') assert.equal((await stat(dest)).mode & 0o777, 0o640)
})
test('fractional JWT dates preserve nanoseconds, sign and exponent', async () => {
  assert.equal(jwt.numericDate('1700000000.123').display, '2023-11-15 06:13:20.123')
  assert.equal(jwt.numericDate('-0.5').display, '1970-01-01 07:59:59.500')
  assert.equal(jwt.numericDate('1800000000.123456789').display, '2027-01-15 16:00:00.123456789')
  assert.equal(jwt.numericDate('1e-9').display, '1970-01-01 08:00:00.000000001')
  assert.equal(jwt.numericDate('1e-10').display, '时间格式错误')
  assert.equal(jwt.numericDate('1e999999').display, '时间格式错误')
})
test('timestamp offsets reject negatives and failed rows retain raw input on copy', async () => {
  assert.throws(() => time.shiftAmount('-1'), /非负整数/)
  assert.equal(time.shiftAmount(' +2 '), 2)
  const rows = time.convertBatch('0\n \nbad')
  assert.equal(time.batchText(rows), '1970-01-01 08:00:00\n失败（bad）')
})

test('Swing dates reject sub-millisecond values and contradictory offsets', () => {
  assert.throws(() => time.parse('2024-04-01 00:00:00.1234', time.bj))
  assert.throws(() => time.parse('2024-04-01 00:00:00Z', time.bj))
  assert.throws(() => time.epoch('9999999999999999999'))
  const ny = 'America/New_York'
  assert.throws(() => time.parse('2024-11-03 01:30', ny))
  assert.throws(() => time.parse('2024-03-10 02:30', ny))
  for (const offset of ['-04:00', '-05:00']) {
    const local = '2024-11-03 01:30:00' + offset
    assert.equal(time.wall(time.parse(local, ny), ny), local)
  }
})
test('JWT state compares exact boundaries', () => {
  const nbf = jwt.numericDate('1.000000001'),
    exp = jwt.numericDate('1.000000002')
  assert.match(jwt.timeStatus({ nbf, exp }, 1000), /尚未生效/)
  assert.match(jwt.timeStatus({ nbf, exp }, 1001), /已过期/)
})
test('paged search streams nested escaped keys with offsets identifying the correct sibling', () => {
  const text = '{"a":[{"id":"\\u0031"},{"\\u0069d":"1"}]}'
  assert.ok(json.searchOffsets)
  const root = json.transform(text, 'preview').root
  const rows = json.searchOffsets(text, true, 'id', false, '节点', 0)
  assert.equal(rows.total, 2)
  assert.equal(json.nodeAt(root, rows.page[1].offset), root.children[0].children[1].children[0])
  assert.equal(json.searchOffsets(text, true, '1', false, '全部', 0).total, 2)
})
