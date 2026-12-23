import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { ZipFile } from 'yazl'
import { installApks } from '../src/main/adb/install.ts'

async function archive(t, entries) {
  const dir = await mkdtemp(join(tmpdir(), 'hitools-apks-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const zip = new ZipFile()
  for (const name of entries) zip.addBuffer(Buffer.from(name), name)
  zip.end()
  const path = join(dir, 'my bundle.APKS')
  await writeFile(path, await buffer(zip.outputStream))
  return path
}
test('APKS streams a device split set into private files and removes them after adb fails', async (t) => {
  const names = ['splits/base-master.apk', 'splits/base-zh.apk']
  const file = await archive(t, ['toc.pb', ...names])
  let files
  let checks = 0
  const result = await installApks(
    {
      async checkUser() {
        checks++
      },
      async text(args) {
        files = args.slice(4)
        assert.deepEqual(args.slice(0, 4), ['install-multiple', '-r', '--user', '10'])
        assert.deepEqual(await Promise.all(files.map((f) => readFile(f, 'utf8'))), names)
        return 'Failure [INSTALL_FAILED_INVALID_APK]'
      }
    },
    '10',
    [file],
    () => {}
  )
  assert.match(result.failures[0], /INSTALL_FAILED_INVALID_APK/)
  assert.ok(checks >= 2)
  for (const file of files) await assert.rejects(readFile(file), { code: 'ENOENT' })
})
test('APKS rejects ambiguous, empty and duplicate sets before calling adb install', async (t) => {
  for (const files of [
    ['toc.pb'],
    ['base.apk', 'base.apk'],
    ['standalones/standalone-1.apk', 'splits/base-master.apk']
  ]) {
    const file = await archive(t, files)
    let ran = false
    const result = await installApks(
      {
        async checkUser() {},
        async text() {
          ran = true
          return 'Success'
        }
      },
      '0',
      [file],
      () => {}
    )
    assert.equal(ran, false)
    assert.equal(result.failures.length, 1)
  }
})
test('manual split installation uses one adb session and allowlisted options only', async () => {
  const calls = []
  const adb = {
    async checkUser() {},
    async text(args) {
      calls.push(args)
      return 'Success'
    }
  }
  const files = ['/tmp/base.apk', '/tmp/split.apk']
  const result = await installApks(adb, '0', files, () => {}, {
    split: true,
    replace: false,
    test: true,
    downgrade: true
  })
  assert.deepEqual(calls, [['install-multiple', '-R', '-t', '-d', '--user', '0', ...files]])
  assert.equal(result, '安装成功')
})
