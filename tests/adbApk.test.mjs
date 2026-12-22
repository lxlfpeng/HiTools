import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { fromBufferPromise } from 'yauzl'
import * as protocol from '../src/main/adb/protocol.ts'

const files = [
  '/data/app/one/base.apk',
  '/data/app/one/split_config.arm64_v8a.apk',
  '/data/app/one/split_config.zh.apk'
]
test('pm path keeps every installed APK and puts the base first', () => {
  assert.equal(typeof protocol.apkPaths, 'function')
  assert.deepEqual(
    protocol.apkPaths([files[1], files[0], files[2]].map((f) => 'package:' + f).join('\r\n')),
    files
  )
  for (const output of [
    '',
    'package:relative.apk',
    'package:/x/../x.apk',
    'package:/base.apk\npackage:bad',
    'package:/a/base.apk\npackage:/b/base.apk'
  ]) {
    assert.throws(() => protocol.apkPaths(output))
  }
  const name = protocol.apkFileName('dev.demo', { label: '示例'.repeat(100), version: '2' }, true)
  assert.match(name, /dev.demo-2\.apks$/)
  assert.ok(Buffer.byteLength(name) <= 255)
})

async function scenario(t, n = 3) {
  const dir = await mkdtemp(join(tmpdir(), 'hitools-apk-case-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const paths = files.slice(0, n)
  const blobs = new Map(paths.map((p, i) => [p, Buffer.from('sample-' + i)]))
  const pulls = []
  let version = 1
  const adb = {
    checkUser: async (user) => assert.equal(user, '10'),
    apks: async (pkg, user) => {
      assert.equal(pkg, 'dev.demo')
      assert.equal(user, '10')
      return paths.slice()
    },
    shell: async (cmd) =>
      paths
        .filter((p) => cmd.includes("'" + p + "'"))
        .map((p) => '81a4|' + blobs.get(p).length + '|17|1:' + version + ':a:b')
        .join('\n'),
    pull: async (remote, dest) => {
      pulls.push(remote)
      await writeFile(dest, blobs.get(remote))
    }
  }
  const { captureApks } = await import('../src/main/adb/apkTransfer.ts')
  return {
    adb,
    blobs,
    pulls,
    change: () => version++,
    capture: (opts) => captureApks(adb, 'dev.demo', '10', paths, dir, opts)
  }
}

test('APKS stores exact original bytes and names for all splits', async (t) => {
  const { capture, blobs } = await scenario(t)
  const result = await capture()
  const archive = await fromBufferPromise(await readFile(result.path))
  try {
    assert.equal(archive.entryCount, 3)
    const names = []
    for await (const entry of archive.eachEntry()) {
      names.push(entry.fileName)
      assert.equal(entry.compressionMethod, 0)
      assert.deepEqual(
        await buffer(await archive.openReadStreamPromise(entry)),
        blobs.get('/data/app/one/' + entry.fileName)
      )
    }
    assert.deepEqual(names, ['base.apk', 'split_config.arm64_v8a.apk', 'split_config.zh.apk'])
  } finally {
    archive.close()
  }
})
test('a standalone APK is passed to the parser without wrapping', async (t) => {
  const { capture } = await scenario(t, 1)
  assert.equal(await readFile((await capture()).path, 'utf8'), 'sample-0')
})
test('analysis size limits are enforced before pulling and cancellation stops subsequent splits', async (t) => {
  const { capture, pulls } = await scenario(t)
  await assert.rejects(capture({ maxBytes: 20 }), /512 MiB/)
  assert.equal(pulls.length, 0)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(capture({ signal: controller.signal }), { name: 'AbortError' })
  assert.equal(pulls.length, 0)
})
for (const issue of ['renamed', 'replaced', 'short', 'user', 'offline']) {
  test('partial transfers are rejected when an installed split changes: ' + issue, async (t) => {
    const { capture, adb, pulls, change } = await scenario(t)
    const pull = adb.pull
    adb.pull = async (path, dest) => {
      await pull(path, dest)
      if (pulls.length !== 2) return
      if (issue === 'renamed') adb.apks = async () => [files[0], files[1], '/data/app/one/split_new.apk']
      if (issue === 'replaced') change()
      if (issue === 'short') await writeFile(dest, 'x')
      if (issue === 'user')
        adb.checkUser = async () => {
          throw Error('用户已切换')
        }
      if (issue === 'offline') throw Error('设备连接已变化')
    }
    await assert.rejects(capture(), /更新|变化|大小|用户/)
  })
}

test('long package IDs and versions cannot exceed the host filename limit', () => {
  const pkg = 'dev.' + 'a'.repeat(240)
  for (const split of [false, true]) {
    const name = protocol.apkFileName(pkg, { version: '1'.repeat(60), label: '中文' }, split)
    assert.ok(Buffer.byteLength(name) <= 255)
    assert.ok(name.includes(pkg))
    assert.ok(name.endsWith(split ? '.apks' : '.apk'))
  }
})

test('APK suggestions avoid Windows device names even before an extra extension', () => {
  for (const pkg of ['con.demo', 'Aux.client', 'NUL', 'lpt9.app', 'COM1.tool', 'prn.util']) {
    for (const split of [false, true]) {
      const suffix = pkg + (split ? '.apks' : '.apk')
      assert.equal(protocol.apkFileName(pkg, undefined, split), '_' + suffix)
    }
  }
  assert.equal(protocol.apkFileName('dev.app', { label: 'COM¹.exe' }), '_COM¹.exe-dev.app.apk')
  assert.equal(protocol.apkFileName('dev.app', { label: 'NUL .data' }), '_NUL .data-dev.app.apk')
  assert.equal(protocol.apkFileName('dev.app', { label: 'CON' }), 'CON-dev.app.apk')
  assert.equal(protocol.apkFileName('com10.dev'), 'com10.dev.apk')
  const long = protocol.apkFileName('dev.app', { label: 'CON.' + '中文'.repeat(70) })
  assert.ok(long.startsWith('_CON.') && Buffer.byteLength(long) <= 255 && long.endsWith('dev.app.apk'))
  assert.throws(() => protocol.apkFileName('aux.' + 'a'.repeat(247)), /过长/)
})
