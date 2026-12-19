import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  child,
  devices,
  directoryCommand,
  entries,
  inventory,
  metrics,
  packageId,
  processes,
  quote,
  remotePath
} from '../src/main/adb/protocol.ts'
import { rates } from '../src/renderer/src/features/adb/rates.ts'
import { parseLine } from '../src/renderer/src/features/adb/log.ts'

test('ADB detects USB and wireless targets without treating offline phones as online', () => {
  assert.deepEqual(
    devices(
      'List of devices attached\r\nA123 device usb:2 model:Pixel_8 transport_id:2\n192.168.1.1:5555 offline\nC unauthorized\n* daemon started successfully *'
    ),
    [
      { serial: 'A123', model: 'Pixel 8', state: 'device' },
      { serial: '192.168.1.1:5555', model: '192.168.1.1:5555', state: 'offline' },
      { serial: 'C', model: 'C', state: 'unauthorized' }
    ]
  )
})
test('file operations quote device names and refuse traversal, root mutation and malformed packages', () => {
  assert.equal(quote("a'b; $x"), "'a'\\''b; $x'")
  assert.ok(directoryCommand("/sdcard/d'ay").includes("cd '/sdcard/d'\\''ay'"))
  assert.equal(child('/', '相册 & 资料'), '/相册 & 资料')
  for (const name of ['', '.', '..', '../etc', '/new', 'a\0', 'a\nb'])
    assert.throws(() => child('/sdcard', name))
  for (const path of ['/', '///', '/data/..', 'local']) assert.throws(() => remotePath(path))
  for (const id of ['bad;name', '-p', 'a b', 'com.android.x|x']) assert.ok(!packageId.test(id))
})
test('directory listing keeps readable entries, spaces and vertical bars when other paths are denied', () => {
  const { rows, partial } = entries('81b4|6|100|./名字 | a \n41ed|4096|20|./Download\n!partial\n')
  assert.equal(partial, true)
  assert.equal(rows[0].dir, true)
  assert.deepEqual(rows[1], { dir: false, name: '名字 | a ', bytes: 6, modified: 100000 })
  assert.throws(() => entries('not a directory'))
})
test('app metadata requires a complete inventory for the right Android user', () => {
  const response = 'DEFAULT ico\nAPP {"id":"dev.hitools.app","icon":"*"}\nEND 10\n'
  assert.equal(inventory(response, '10')[0].icon, 'ico')
  assert.throws(() => inventory(response, '0'))
  assert.throws(() => inventory(response.slice(0, -7), '10'))
})
test('process list identifies package subprocesses and converts RSS from KiB', () => {
  const result = processes(
    'PID UID USER RSS TIME NAME\n22 0 root 128 00:00:02 init\n12 10012 u0_a12 1024 00:02:31 dev.app:service',
    'package:dev.app uid:10012',
    '0'
  )
  assert.equal(result[0].pkg, 'dev.app')
  assert.equal(result[0].rss, 1048576)
  assert.equal(result[1].pkg, undefined)
})
test('CPU uses counter deltas, foreground FPS resets between applications', () => {
  const next = metrics(
    '105.5 888\nMemTotal: 400 kB\nMemAvailable: 120 kB\ncpu  20 5 10 60 5 0 0 0 0 0\ncpu0 1 2 3 4 5\n/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq:2100000\n  level: 92\n  temperature: 310\n  voltage: 4100\ntopResumedActivity=ActivityRecord{abc u0 dev.test/.Main t2}'
  )
  assert.equal(next.foreground, 'dev.test')
  assert.equal(next.cpu[1].mhz, 2100)
  assert.equal(next.used, 280)
  assert.equal(next.temperature, 31)
  assert.equal(next.voltage, 4.1)
  next.frames = 150
  const last = {
    cpu: [{ id: 'cpu', idle: 35, total: 50 }],
    frames: 30,
    uptime: 103.5,
    foreground: 'dev.test'
  }
  assert.deepEqual(rates(next, last), { cpu: { cpu: 40 }, fps: 60 })
  assert.equal(rates(next, { ...last, foreground: 'other' }).fps, NaN)
  assert.equal(rates({ ...next, frames: 1 }, last).fps, NaN)
})
test('threadtime logcat preserves the full message and filters by tag and PID', () => {
  const raw = '12-18 22:05:38.917   456   518 W netd    : info: 中文'
  assert.deepEqual(parseLine(raw, 1), {
    raw,
    id: 1,
    pid: '456',
    level: 'W',
    tag: 'netd',
    short: 'W/netd: info: 中文'
  })
})

test('the process list only associates a package in the selected Android user', () => {
  const rows = processes(
    '11 10012 u0_a12 123 00:00:03 dev.app\n22 1010012 u10_a12 100 00:00:04 dev.app',
    'package:dev.app uid:1010012',
    '10'
  )
  assert.equal(rows[0].pkg, undefined)
  assert.equal(rows[1].pkg, 'dev.app')
})

test('a matching process name alone never establishes package ownership', () => {
  const ps = '8 10002 u0_a2 135 00:00:00 dev.a:service'
  for (const packages of ['package:dev.a uid:10001\npackage:dev.b uid:10002', 'package:dev.a', '']) {
    assert.equal(processes(ps, packages, '0')[0].pkg, undefined)
  }
})
