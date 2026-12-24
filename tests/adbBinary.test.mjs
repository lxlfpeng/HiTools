import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, lstat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { client } from '../src/main/adb/client.ts'
import { shellBytes } from '../src/main/adb/binaryShell.ts'
import { buffer } from 'node:stream/consumers'

test('shell output handles split markers, every byte, CRLF and trailing CR without guessing', async () => {
  const bytes = Buffer.concat([
    Buffer.from(Array.from({ length: 256 }, (_, i) => i)),
    Buffer.from('\r\r\n\n\r')
  ])
  for (const translated of [false, true]) {
    const wire = Buffer.concat([Buffer.from('\n'), bytes])
    const input = translated ? Buffer.from(wire.toString('latin1').replaceAll('\n', '\r\n'), 'latin1') : wire
    const chunks = Array.from(input, (byte) => Buffer.from([byte]))
    assert.deepEqual(await buffer(shellBytes(chunks)), bytes)
  }
  assert.deepEqual(await buffer(shellBytes([Buffer.from('\r\n')])), Buffer.alloc(0))
  for (const invalid of ['', '\r', 'other']) await assert.rejects(buffer(shellBytes([Buffer.from(invalid)])))
})

// Exercise the real client with a fake host ADB and a private, local run-as directory.
// Simulate CRT output expansion, input CRLF folding and Ctrl-Z as end of file.
const fixture = `#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ "$1" = devices ]; then echo 'phone device transport_id:1'; exit; fi
shift 2
[ "$1" = shell ] && [ "$2" = -T ] || exit 2
cmd="$3"
case "$cmd" in
  'getprop ro.serialno;'*) echo phone ;;
  'id -u') echo 2000 ;;
  *'if [ -d '*) exit 0 ;;
  *'mv -T '*) [ -f uploaded ] ;;
  *'cat > '*|*'base64 -d > '*)
    perl -0777 -pe 's/\\x1a.*//s; s/\\r\\n/\\n/g' |
      case "$cmd" in
        *'base64 -d > '*) base64 -d ;;
        *) cat ;;
      esac > uploaded ;;
  *'head -c '*|*'run-as '*'cat '*)
    case "$cmd" in *missing*) echo 'read failed' >&2; exit 1 ;; esac
    { case "$cmd" in 'echo; '*) echo ;; esac; cat original; } |
      if [ -e raw ]; then cat; else perl -pe 's/\\n/\\r\\n/g'; fi ;;
  *) echo 'unexpected fixture command' >&2; exit 2 ;;
esac
`
const remote = '/data/data/dev.test/data.bin'
const payload = Buffer.alloc(196613, Buffer.from([0, 13, 10, 10, 26, 255, 13, 13, 10, 0, 13]))
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hitools-binary-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = (name) => join(dir, name)
  await writeFile(file('adb'), fixture, { mode: 0o700 })
  await writeFile(file('original'), payload)
  return { adb: client(file('adb'), 'phone', '1'), file }
}

const options = { skip: process.platform === 'win32' }
test('run-as downloads preserve binary data on translated and raw shell pipes', options, async (t) => {
  const { adb, file } = await setup(t)
  for (const mode of ['translated', 'raw']) {
    await writeFile(file(mode), '')
    await adb.pull(remote, file(mode + '.bin'))
    const actual = await readFile(file(mode + '.bin'))
    assert.equal(actual.length, payload.length)
    assert.ok(actual.equals(payload))
  }
  await assert.rejects(adb.pull(remote + '.missing', file('missing')), /read failed/)
})

test('Windows run-as uploads preserve CRLF and Ctrl-Z across multiple chunks', options, async (t) => {
  const { adb, file } = await setup(t)
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const source = await lstat(file('original'), { bigint: true })
    await adb.upload(file('original'), remote, source, async () => true)
  } finally {
    Object.defineProperty(process, 'platform', platform)
  }
  const actual = await readFile(file('uploaded'))
  assert.equal(actual.length, payload.length)
  assert.ok(actual.equals(payload))
})

test('content sniffing preserves PNG signatures and text line endings on Windows', options, async (t) => {
  const { adb, file } = await setup(t)
  const png = Buffer.from('89504e470d0a1a0a000d0a', 'hex')
  await writeFile(file('original'), png)
  assert.deepEqual(await adb.preview('/sdcard/unknown'), {
    image: 'data:image/png;base64,' + png.toString('base64')
  })
  const text = 'a\nb\r\nc\r'
  await writeFile(file('original'), text)
  assert.deepEqual(await adb.preview('/sdcard/unknown'), { text })
})
