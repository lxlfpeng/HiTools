import test from 'node:test'
import assert from 'node:assert/strict'
import { logPacket } from './fixtures/logcat.mjs'
import { logcatDecoder } from '../src/main/adb/logcat.ts'
import * as tools from '../src/renderer/src/features/adb/log.ts'
const row = (message, id = 0, tag = 'AndroidRuntime', pid = '42') =>
  tools.logRow({ seconds: 100, nanos: id, pid, tid: '12', level: 'E', tag, message }, id, 'dev.a')
test('logcat v4 UID identifies restarted processes without trusting reused PIDs or shared UIDs', () => {
  const packet = logPacket('hello')
  packet.writeUInt32LE(10002, 24)
  const [entry] = logcatDecoder()(packet)
  assert.equal(entry.uid, '10002')
  const snapshot = tools.ownersOf({
    user: '0',
    rows: [{ pid: 123, uid: '10001', pkg: 'dev.a' }],
    uids: { 10002: 'dev.b' }
  })
  assert.equal(snapshot(entry).pkg, 'dev.b')
  assert.equal(snapshot({ ...entry, uid: '10003' }).pkg, undefined)
  assert.equal(snapshot({ ...entry, uid: '10001', pid: '345' }).pkg, undefined)
  assert.equal(snapshot({ ...entry, uid: '10002', pid: '567' }).packageUser, '0')
})
test('logcat filters combine exclusions, literal phrases, highlights and exact Android profiles', () => {
  const f = {
    ...tools.defaults,
    pkg: 'dev.a',
    user: '0',
    q: 'GET /api -tag:chat -message:"ping ok" -package:dev.b -pid:23'
  }
  const match = tools.query(f)
  const a = { ...row('get /API response'), packageUser: '0' }
  assert.ok(match.accept(a))
  for (const b of [
    { packageUser: '10' },
    { pkg: 'dev.abc' },
    { pid: '23' },
    { tag: 'Chatty' },
    { message: 'GET /api ping ok' }
  ])
    assert.ok(!match.accept({ ...a, ...b }))
  assert.deepEqual(tools.keywords('token, error，token'), ['token', 'error'])
  assert.deepEqual(tools.regexHits('GET /api GET /b', /GET\s+\/\w+/gi), [
    [0, 8],
    [9, 15]
  ])
})
test('logcat event groups keep unrelated processes and later stack traces separate', () => {
  const rows = [
    row('FATAL EXCEPTION: main'),
    row('other', 1, 'net'),
    row('Process: dev.a, PID: 42', 2),
    row('at dev.a.Main.run()', 3),
    row('at unrelated()', 4, 'AndroidRuntime', '22'),
    row('ANR in dev.b', 5, 'ActivityManager'),
    row('Reason: timeout', 6, 'ActivityManager'),
    row('Fatal signal 11 (SIGSEGV)', 7, 'libc')
  ]
  const groups = tools.incidents(rows)
  assert.deepEqual(
    groups.map((e) => [e.kind, e.rows.length]),
    [
      ['Java', 3],
      ['ANR', 2],
      ['Native', 1]
    ]
  )
  assert.equal(tools.incidents([row('fatal exception count = 2'), row('no ANR in testing')]).length, 0)
})
test('offline threadtime import preserves multiline stacks, milliseconds, year and plain text', () => {
  const raw =
    '2025-12-31 23:59:58.444321 4242 42 E AndroidRuntime: FATAL EXCEPTION: main\n    at dev.Test\n01-01 00:00:00.125 4242 42 I Tag     : next'
  const rows = tools.parseLogs(raw)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].message, 'FATAL EXCEPTION: main\n    at dev.Test')
  assert.equal(rows[0].nanos, 444321000)
  assert.equal(rows[1].tag, 'Tag')
  assert.equal(rows[1].date.getFullYear(), 2026)
  assert.equal(rows.map((r) => r.raw).join('\n'), raw)
  const test = tools.query({
    ...tools.defaults,
    since: '2026-01-01T00:00:00.125',
    until: '2026-01-01T00:00:00.125'
  })
  assert.deepEqual(rows.filter(test.accept), [rows[1]])
  assert.deepEqual(
    tools.parseLogs('hello\nworld\n').map((r) => r.raw),
    ['hello', 'world']
  )
  assert.equal(test.accept(tools.parseLogs('no timestamp')[0]), false)
  assert.throws(() => tools.parseLogs('binary\x00test'))
})
test('system ANR matches the verified target process across the entire group only', () => {
  const snapshot = tools.ownersOf({ user: '0', rows: [{ pid: 42, uid: '10001', pkg: 'dev.a' }] })
  const entries = ['ANR in dev.a:push (dev.a/.Main)', 'PID: 42', 'Reason: Input dispatch timed out'].map(
    (s, i) => {
      const r = { ...row(s, i, 'ActivityManager', '845'), pkg: 'system_server' }
      return { ...r, ...snapshot(r) }
    }
  )
  const [e] = tools.incidents(entries)
  const accept = (user, pkg = 'dev.a') => tools.query({ ...tools.defaults, user, pkg }).accept
  assert.equal(entries.filter((r) => accept('0')(r, e.target)).length, 3)
  assert.ok(!accept('10')(entries[0], e.target))
  assert.ok(!accept('0', 'dev.ab')(entries[1], e.target))
  const [other] = tools.incidents([{ ...entries[0], message: 'ANR in dev.other' }, ...entries.slice(1)])
  assert.ok(!accept('0')(entries[0], other.target))
  const [am] = tools.incidents([row('[10,42,dev.a,0,timeout]', 1, 'am_anr', '845')])
  assert.equal(am.target.user, '10')
})
test('native dump joins only the matching fatal signal and includes arm64 and x86 registers', () => {
  const rows = [
    row('Fatal signal 11 (SIGSEGV) in tid 55 (dev.b), pid 55 (dev.b)', 0, 'libc', '55'),
    row('unrelated', 1, 'other'),
    ...[
      '*** *** *** ***',
      'Build fingerprint: demo',
      'ABI: arm64',
      'pid: 55, tid: 55, name: dev.b >>> dev.b <<<',
      'signal 11 (SIGSEGV), code 1',
      '    x0  0000000000000000',
      '    lr  0 sp  0000 pc  1000',
      '    rax 1234  rbx 5678',
      'backtrace:',
      '    #00 pc 00000000 /data/app/libdemo.so'
    ].map((s, i) => row(s, i + 2, 'DEBUG', '700'))
  ]
  const groups = tools.incidents(rows)
  assert.equal(groups.length, 1)
  assert.equal(groups[0].rows.length, 11)
  assert.match(groups[0].rows.at(-1).message, /libdemo/)
  const changed = rows.map((r) => ({ ...r, message: r.message.replace('pid: 55', 'pid: 56') }))
  assert.equal(tools.incidents(changed).length, 2)
})
test('custom Java throwable names keep causes and frames and stop at unrelated output', () => {
  const rows = [
    'FATAL EXCEPTION: main',
    'Process: dev.a, PID: 42',
    'dev.a.NetworkFailure: no connection',
    '    at dev.a.Request.doWork(Request.java:31)',
    'Caused by: dev.a.BrokenPipe',
    '    at dev.a.Socket.read(Socket.java:4)',
    'service restarted',
    '    at unrelated'
  ].map((s, i) => row(s, i))
  assert.equal(tools.incidents(rows)[0].rows.length, 6)
})
test('quick menu matches exact tag/package and the marker survives delayed owner discovery', () => {
  const r = row('GET', 1, 'Api')
  assert.equal(tools.marker(r), tools.marker({ ...r, pkg: undefined }))
  assert.ok(
    !tools.query({ ...tools.defaults, tag: 'Api', exactTag: true }).accept({ ...r, tag: 'ApiClient' })
  )
  assert.ok(tools.query({ ...tools.defaults, tag: 'Api' }).accept({ ...r, tag: 'ApiClient' }))
  const q = tools.query({ ...tools.defaults, skipPkg: 'dev.a', skipTag: 'Api' })
  assert.ok(!q.accept(r))
  assert.ok(q.accept({ ...r, pkg: 'dev.app', tag: 'ApiClient' }))
})
