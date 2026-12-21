import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  apkFileName,
  child,
  devices,
  directoryCommand,
  displayGeometry,
  entries,
  inventory,
  frozenPackages,
  freezeHeader,
  packageReader,
  packageStorage,
  metrics,
  packageId,
  processes,
  topCommand,
  quote,
  remotePath
} from '../src/main/adb/protocol.ts'
import { frameLayers, layerFrames, readPerformance } from '../src/main/adb/performance.ts'
import { rates } from '../src/renderer/src/features/adb/rates.ts'
import { logPacket } from './fixtures/logcat.mjs'
import { logcatDecoder } from '../src/main/adb/logcat.ts'
import { logRow, resumeTime } from '../src/renderer/src/features/adb/log.ts'

test('ADB detects USB and wireless targets without treating offline phones as online', () => {
  assert.deepEqual(
    devices(
      'List of devices attached\r\nA123 device usb:2 model:Pixel_8 transport_id:2\n192.168.1.1:5555 offline\nC unauthorized\n* daemon started successfully *'
    ),
    [
      { serial: 'A123', model: 'Pixel 8', state: 'device', transportId: '2' },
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
  assert.deepEqual(rows[1], { mode: 0x81b4, dir: false, name: '名字 | a ', bytes: 6, modified: 100000 })
  assert.throws(() => entries('not a directory'))
})
test('only interactive browsing resolves link targets, including links to regular files', () => {
  const listing =
    'a1ff|7|10|./doc.txt\na1ff|8|20|./sdcard\ntarget|81a4|605|40|./doc.txt\ntarget|41ed|4096|50|./sdcard\n'
  assert.deepEqual(
    entries(listing).rows.map((r) => [r.name, r.dir, r.bytes]),
    [
      ['sdcard', true, 4096],
      ['doc.txt', false, 605]
    ]
  )
  assert.deepEqual(entries(listing, false).rows, [])
  assert.doesNotMatch(directoryCommand('/sdcard', false), /stat -L/)
})
test('screen geometry uses the default display even with a virtual display first', () => {
  assert.deepEqual(
    displayGeometry(
      '  Display: mDisplayId=2\n cur=1x1\n mRotation=0\n Display: mDisplayId=0 (organized)\n cur=2160x1080\n mRotation=1 mFlag=0'
    ),
    { width: 2160, height: 1080, rotation: 1 }
  )
  assert.equal(displayGeometry('permission denied'), undefined)
})
test('app metadata requires a complete inventory for the right Android user', () => {
  const response = 'DEFAULT ico\nAPP {"id":"dev.hitools.app","icon":"*"}\nEND 10\n'
  assert.equal(inventory(response, '10')[0].icon, 'ico')
  assert.throws(() => inventory(response, '0'))
  assert.throws(() => inventory(response.slice(0, -7), '10'))
})
test('ColorOS freeze status is scoped to the user and refreshed even for cached disabled apps', () => {
  const dump = [
    '  Package [dev.a] (123):',
    '    User 0: installed=true enabled=2 ofs=2 stopped=true',
    '    User 10: installed=true enabled=2 ofs=0',
    '  Package [dev.b] (234):',
    '    User 0: installed=true enabled=2 ofs=0',
    '    User 10: installed=true enabled=2 ofs=2',
    '  Package [dev.c] (345):',
    '    User 0: installed=true enabled=2 ofs=20',
    '  Package [dev.d] (456):',
    '    User 0: installed=true enabled=2',
    '  Package [dev.e] (567):',
    '    User 0: installed=false enabled=2 ofs=2'
  ].join('\n')
  const frozen = frozenPackages(dump, '0')
  assert.equal(frozen('dev.a'), true)
  assert.equal(frozen('dev.b'), false)
  for (const id of ['dev.c', 'dev.d', 'dev.e', 'missing']) assert.equal(frozen(id), null)
  assert.equal(frozenPackages(dump, '10')('dev.b'), true)
  assert.equal(frozenPackages('Permission denied', '0')('dev.a'), null)
  assert.equal(frozenPackages('STANDARD', '0')('dev.a'), false)
  assert.equal(freezeHeader('FREEZE 0 []', '0')('dev.a'), false)
  assert.equal(freezeHeader('FREEZE 0 ["dev.a"]', '0')('dev.a'), true)
  assert.equal(freezeHeader('FREEZE 0 []', '10'), undefined)
  assert.equal(freezeHeader('FREEZE 0 [', '0'), undefined)
  const cache = new Map([['dev.b', { id: 'dev.b', key: 'v', enabled: false, frozen: true }]])
  const reader = packageReader('0', cache, undefined, frozen)
  reader.accept('APP {"id":"dev.a","enabled":false}')
  reader.accept('HIT {"id":"dev.b","key":"v"}')
  reader.accept('END 0')
  assert.deepEqual(
    reader.finish().map((app) => app.frozen),
    [true, false]
  )
  const enabled = packageReader('0', cache, undefined, frozen)
  enabled.accept('APP {"id":"dev.a","enabled":true}')
  enabled.accept('END 0')
  assert.equal(enabled.finish()[0].frozen, false)
})
test('app cache reuses matching metadata only and replaces volatile storage measurements', () => {
  const cache = new Map([['dev.a', { id: 'dev.a', key: 'rev', icon: 'old', appSize: 50, dataSize: 100 }]])
  const reader = packageReader('0', cache)
  reader.accept('HIT {"id":"dev.a","key":"rev","dataSize":20}')
  reader.accept('END 0')
  const [app] = reader.finish()
  assert.equal(app.icon, 'old')
  assert.equal(app.dataSize, 20)
  assert.equal(app.appSize, undefined)
  assert.throws(() => packageReader('0', cache).accept('HIT {"id":"dev.a","key":"wrong"}'))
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
test('top keeps precise CPU time, normalizes RES and verifies subprocess ownership', () => {
  const rows = processes(
    [
      'Tasks: 5 total',
      '  PID %CPU TIME+ RES UID USER NAME [ARGS]',
      '  10 100.5 1:01.12 1024K 10001 u0_a1 dev.a:push dev.a:push',
      '  11 2.0 2:31.40 1.5M 10002 u0_a2 dev.a dev.a',
      '  12 0.0 0:00.00 0 0 root [kworker] [kworker]',
      '  13 0.0 0:00.00 1G 2000 shell top ' + topCommand,
      '  14 1.0 0:01.45 1G 1010001 u10_a1 dev.a dev.a'
    ].join('\r\n'),
    'package:dev.a uid:10001',
    '0',
    true
  )
  assert.deepEqual(
    rows.map((r) => r.pid),
    [14, 11, 10, 12]
  )
  assert.deepEqual(
    rows.map((r) => r.pkg),
    [undefined, undefined, 'dev.a', undefined]
  )
  assert.equal(rows[1].rss, 1.5 * 1024 ** 2)
  assert.equal(rows[2].cpu, 100.5)
  assert.equal(rows[2].time, '1:01.12')
  assert.equal(rows[2].identity, processes('10 10001 u0_a1 1024 00:01:01 dev.a:push', '', '0')[0].identity)
})
test('legacy top recognizes CPU% and RSS without granting actions to a textual UID', () => {
  const [row] = processes(
    'PID PR CPU% S #THR VSS RSS PCY UID Name\n98 1 9% R 2 2048K 512K fg u0_a1 dev.a',
    'package:dev.a uid:10001',
    '0',
    true
  )
  assert.equal(row.user, 'u0_a1')
  assert.equal(row.cpu, 9)
  assert.equal(row.rss, 524288)
  assert.equal(row.pkg, undefined)
  assert.equal(row.time, '—')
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
  assert.deepEqual(rates(next, last), { cpu: { cpu: 50 }, fps: 60 })
  assert.equal(rates(next, { ...last, foreground: 'other' }).fps, NaN)
  assert.equal(rates({ ...next, frames: 1 }, last).fps, NaN)
})
test('performance averages per-core AYA loads with iowait, sensor names and MemFree fallback', () => {
  const sample = metrics(
    [
      '90061.55 888',
      'MemTotal: 4000 kB',
      'MemFree: 120 kB',
      'cpu0 10 0 0 80 0 0 0 0',
      'cpu3 10 0 0 80 0 0 0 0',
      '/sys/devices/system/cpu/cpu3/cpufreq/scaling_cur_freq:1804800',
      '__CPU_END__',
      'cpu3 10 0 0 83 1 0 0 0',
      'cpu0 16 0 0 82 0 0 0 0',
      'Temperature{mValue=32.5, mType=0, mName=CPU0, mStatus=0}',
      'Temperature{mValue=36.5, mType=0, mName=CPU0, mStatus=0}',
      'Temperature{mValue=37.5, mType=0, mName=CPU3, mStatus=0}',
      'Temperature{mValue=24.0, mType=3, mName=SKIN, mStatus=0}',
      'ResumedActivity: ActivityRecord{aaa u0 dev.launcher/Main}'
    ].join('\r\n')
  )
  assert.equal(sample.used, 3880)
  assert.equal(sample.cpuTemperature, 37)
  assert.equal(sample.foreground, 'dev.launcher')
  assert.equal(sample.cpu[0].mhz, 1804)
  assert.deepEqual(rates(sample).cpu, { cpu0: 75, cpu3: 25, cpu: 50 })
  assert.equal(metrics('1.5\ntop-activity 321:dev.x/u0a64').foreground, 'dev.x')
})
test('display flips take precedence, including zero and counter resets', async () => {
  const data = await readPerformance(async (cmd) => (cmd.startsWith('cat ') ? '12.50\n' : 'flips=0'))
  assert.equal(data.flips, 0)
  const later = { ...data, flips: 45, flipTime: data.flipTime + 750 }
  assert.equal(rates(later, data).fps, 60)
  assert.equal(rates(later).fps, NaN)
  assert.equal(rates({ ...later, flips: 0 }, data).fps, 0)
  assert.equal(rates({ ...later, flips: 2, flipTime: later.flipTime + 1000 }, later).fps, NaN)
})
test('SurfaceFlinger filters layers, escapes names and uses the fastest valid presentation series', async () => {
  const name = "SurfaceView[dev.app/It's Main]#12"
  const list = [
    'ActivityRecord{dev.app/a}',
    'Background for SurfaceView dev.app',
    'dev.other',
    'dev.application/foo',
    'RequestedLayerState{' + name + ' parentId=55 z=1}',
    name
  ].join('\n')
  assert.deepEqual(frameLayers(list, 'dev.app'), [name])
  const frames = '16666666\n0 0 0\n1 1000000000 3\n1 1016666667 3\n1 1033333333 3\n1 9223372036854775807 3'
  const layers = layerFrames('1 1000000000 2\n1 1100000000 2\n__LAYER__\n' + frames, ['slow', 'fast'])
  const prev = { uptime: 1, cpu: [], foreground: 'dev.app', layerFrames: layers }
  assert.equal(rates(prev).fps, 60)
  assert.equal(rates({ ...prev, uptime: 2 }, prev).fps, 0)
  const updated = [{ name: 'slow', times: [1000000000, 1100000000, 1200000000] }, layers[1]]
  assert.equal(rates({ ...prev, uptime: 2, layerFrames: updated }, prev).fps, 1)
  assert.equal(rates({ ...prev, uptime: 2, foreground: 'dev.other' }, prev).fps, 60)
  const calls = []
  const data = await readPerformance(async (cmd) => {
    calls.push(cmd)
    if (cmd.startsWith('cat ')) return '30.2\ntopResumedActivity=ActivityRecord{xxx u0 dev.app/.Main}'
    if (cmd.endsWith('--list')) return list
    if (cmd.includes('--latency')) return frames
    return ''
  })
  assert.equal(calls.at(-1), 'dumpsys SurfaceFlinger --latency ' + quote(name))
  assert.equal(rates(data).fps, 60)
})
test('gfxinfo remains a fallback when SurfaceFlinger is unavailable', async () => {
  const data = await readPerformance(async (cmd) => {
    if (cmd.startsWith('cat ')) return '3.2\nmResumedActivity=ActivityRecord{abc u0 dev.test/.A}'
    if (cmd.startsWith('dumpsys gfxinfo dev.test ')) return 'Total frames rendered: 150'
    throw Error('not supported')
  })
  assert.equal(data.frames, 150)
  assert.equal(data.cpuTemperature, undefined)
  assert.equal(rates(data).fps, NaN)
})

test('Logcat resumes one nanosecond early without rounding or losing the second boundary', () => {
  assert.equal(resumeTime('1797675948.000000000'), '1797675947.999999999')
  assert.equal(resumeTime('1797675948.000000001'), '1797675948.000000000')
  assert.equal(resumeTime('1797675948.266123456'), '1797675948.266123455')
})
test('binary Logcat keeps multiline messages through fragmented UTF-8, v1 and v4 headers', () => {
  const message = '异常: 中文\n\tat foo.bar.run()\n\n    caused by: failed'
  const bytes = Buffer.concat([
    logPacket(message, { header: 20, tag: 'netd', priority: 5 }),
    logPacket('second')
  ])
  for (const step of [1, 7, bytes.length]) {
    const decode = logcatDecoder()
    const entries = []
    for (let i = 0; i < bytes.length; i += step) entries.push(...decode(bytes.subarray(i, i + step)))
    assert.equal(entries.length, 2)
    const row = logRow(entries[0], 1)
    assert.equal(row.message, message)
    assert.equal(row.raw, '12-19 17:34:45.266   123   456 W netd: ' + message)
    assert.equal(row.date.getMilliseconds(), 266)
    assert.equal(entries[1].message, 'second')
  }
})

test('Logcat rejects invalid binary headers and keeps independent identical events', () => {
  assert.throws(() => logcatDecoder()(Buffer.from([8, 0, 3, 0])), /Logcat/)
  const packet = logPacket('repeat')
  assert.equal(logcatDecoder()(Buffer.concat([packet, packet])).length, 2)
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

test('diskstats maps owner arrays by package without double counting cache or using corrupt snapshots', () => {
  const data =
    'Latency: 1ms\r\n Package Names: ["dev.b","dev.a"]\nApp Sizes: [100,200]\nApp Data Sizes: [50,150]\nCache Sizes: [10,30]\n'
  const stats = packageStorage(data)
  assert.deepEqual(stats.get('dev.a'), { appSize: 200, dataSize: 120, cacheSize: 30 })
  assert.equal(packageStorage(data.replace('[10,30]', '[10]')).size, 0)
  assert.equal(packageStorage(data.replace('[10,30]', '[]?')).size, 0)
  assert.equal(packageStorage(data.replace('[10,30]', '[-1,30]')).size, 1)
  assert.equal(packageStorage('Permission Denial').size, 0)
})

test('APK filenames start with a safe app label and preserve package and version', () => {
  assert.equal(
    apkFileName('com.tencent.mm', { label: '微信', version: '8.0.50' }),
    '微信-com.tencent.mm-8.0.50.apk'
  )
  assert.equal(apkFileName('dev.a', { label: '测试 应用' }), '测试 应用-dev.a.apk')
  assert.equal(apkFileName('dev.a', { label: 'dev.a', version: '1.0' }), 'dev.a-1.0.apk')
  assert.equal(apkFileName('dev.a'), 'dev.a.apk')
  assert.equal(apkFileName('dev.a', { label: '  试/用:版?  ', version: '1/2' }), '试_用_版_-dev.a-1_2.apk')
  const long = apkFileName('dev.a', { label: '测试📦'.repeat(100), version: '1' })
  assert.ok(Buffer.byteLength(long) <= 255)
  assert.ok(long.endsWith('-dev.a-1.apk'))
  assert.ok(long.isWellFormed())
})

test('file versions retain link identity even when the displayed row follows a directory', () => {
  const version = 'a1ff|7|10|42:9007199254740993:2026-01-10 00:00:01.0 +0800:20'
  const { rows } = entries(version + '|./alias | storage\ntarget|41ed|4096|50|./alias | storage\n')
  assert.equal(rows[0].name, 'alias | storage')
  assert.equal(rows[0].dir, true)
  assert.equal(rows[0].version, version)
})

test('file reads bind both the link and its target, mutations only bind the link', () => {
  const link = 'a1ff|10|20|1:17:20:20'
  const target = '81b4|10|20|1:34:20:20'
  const { rows } = entries(link + '|./link.txt\ntarget|' + target + '|./link.txt\n')
  assert.equal(rows[0].version, link)
  assert.equal(rows[0].sourceVersion, link + '\n' + target)
  assert.ok(directoryCommand('/').includes('target|%f|%s|%Y|%d:%i:%y:%z|%n'))
})
