import { test } from 'node:test'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { checkServer, serverEndpoint } from '../src/main/adb/server.ts'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { detectAdb, localCandidates, readSource, saveSource } from '../src/main/adb/source.ts'

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'adb-source-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('existing custom selection survives upgrade, auto mode and restart', async (t) => {
  const dir = await folder(t)
  const custom = join(dir, 'adb')
  assert.equal(readSource(dir).mode, 'auto')
  await writeFile(join(dir, 'adb-path.txt'), custom)
  assert.deepEqual(readSource(dir), { mode: 'custom', custom })
  saveSource(dir, { mode: 'auto', custom })
  assert.deepEqual(readSource(dir), { mode: 'auto', custom })
})

test('SDK candidates precede absolute PATH entries without searching working directory', () => {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb'
  const sdk = join(tmpdir(), 'sdk')
  const bin = join(tmpdir(), 'bin')
  const paths = localCandidates({ ANDROID_HOME: sdk, PATH: ['', '.', bin, bin].join(delimiter) })
  assert.equal(paths[0], join(sdk, 'platform-tools', exe))
  assert.equal(paths.at(-1), join(bin, exe))
  assert.equal(paths.filter((p) => p === join(bin, exe)).length, 1)
  assert.ok(!paths.includes(exe))
})

test(
  'auto skips unusable SDK tools, falls back to bundle, explicit choices never fall back',
  { skip: process.platform === 'win32' },
  async (t) => {
    const dir = await folder(t)
    async function tool(name, output) {
      const root = join(dir, name)
      await mkdir(root)
      const path = join(root, 'adb')
      await writeFile(path, '#!/bin/sh\n[ "$1" = version ] || exit 1\necho "' + output + '"\n', {
        mode: 0o755
      })
      return path
    }
    const bad = await tool('invalid', 'garbage')
    const bundled = await tool('bundle', 'Android Debug Bridge version 1.0.41\nVersion 37.0.1-15733141')
    const local = await tool('local', 'Android Debug Bridge version 1.0.40')
    const auto = { mode: 'auto', custom: bad }
    assert.deepEqual(await detectAdb(auto, bundled, [bad, local]), {
      source: 'local',
      path: local,
      protocol: 40,
      version: '1.0.40'
    })
    assert.deepEqual(await detectAdb(auto, bundled, [bad]), {
      source: 'bundled',
      path: bundled,
      protocol: 41,
      version: '37.0.1-15733141'
    })
    assert.equal((await detectAdb({ ...auto, mode: 'bundled' }, bundled, [local])).path, bundled)
    await assert.rejects(detectAdb({ ...auto, mode: 'custom' }, bundled, [local]), /版本/)
    await assert.rejects(
      detectAdb({ mode: 'custom', custom: join(dir, 'missing', 'adb') }, bundled, [local]),
      /找不到/
    )
    await assert.rejects(detectAdb({ mode: 'custom', custom: process.execPath }, bundled, [local]), /请选择/)
    await assert.rejects(detectAdb({ ...auto, mode: 'bundled' }, bad, [local]), /版本/)
  }
)

test('the version probe follows ADB socket overrides, including explicit remote hosts', () => {
  assert.deepEqual(serverEndpoint({}), { host: '127.0.0.1', port: 5037 })
  assert.deepEqual(
    serverEndpoint({ ANDROID_ADB_SERVER_ADDRESS: 'host.test', ANDROID_ADB_SERVER_PORT: '5050' }),
    { host: 'host.test', port: 5050 }
  )
  assert.deepEqual(serverEndpoint({ ADB_SERVER_SOCKET: 'tcp:5088', ANDROID_ADB_SERVER_PORT: '5050' }), {
    host: '127.0.0.1',
    port: 5088
  })
  assert.deepEqual(serverEndpoint({ ADB_SERVER_SOCKET: 'tcp:[::1]:5088' }), { host: '::1', port: 5088 })
  assert.deepEqual(serverEndpoint({ ADB_SERVER_SOCKET: 'localfilesystem:/tmp/adb.sock' }), {
    path: '/tmp/adb.sock'
  })
  assert.throws(() => serverEndpoint({ ADB_SERVER_SOCKET: 'unknown:5037' }))
  assert.throws(() => serverEndpoint({ ANDROID_ADB_SERVER_PORT: '70000' }))
})

test('a malformed service response blocks the CLI but an absent server allows normal startup', async (t) => {
  let reply = 'FAIL0004oops'
  const server = createServer((socket) => socket.once('data', () => socket.end(reply)))
  t.after(() => {
    if (server.listening) server.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const endpoint = { host: '127.0.0.1', port: server.address().port }
  await assert.rejects(checkServer(41, endpoint), /无法识别/)
  reply = 'OKAY0004'
  await assert.rejects(checkServer(41, endpoint), /不完整/)
  reply = 'OKAY00040029'
  await checkServer(41, endpoint)
  await assert.rejects(checkServer(40, endpoint), /协议.*40.*41/)
  await new Promise((resolve) => server.close(resolve))
  await checkServer(41, endpoint)
})
