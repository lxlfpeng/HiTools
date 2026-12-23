import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  memoryDetails,
  uidTraffic,
  deviceTraffic,
  frameSnapshot,
  frameDelta,
  trafficDelta
} from '../src/main/adb/perfMetrics.ts'
import { aggregate, report } from '../src/shared/performance.ts'
import { performanceHistory } from '../src/main/adb/perfHistory.ts'
const mb = 1024
test('performance sums app summaries, preserving missing fields and zeros', () => {
  const data = 'Java Heap: 1024 2288\nNative Heap: 2048\nGraphics: 0\nTOTAL PSS: 5120 TOTAL RSS: 88888'
  assert.deepEqual(memoryDetails([data, data]), { pss: 10, java: 2, native: 4, graphics: 0 })
  assert.deepEqual(memoryDetails(['TOTAL 1024 456 333']), { pss: 1 })
  assert.deepEqual(memoryDetails([data, 'No process found']), {})
})
test('performance reads only target UID, excludes tagged and loopback counters, handles resets', () => {
  assert.deepEqual(
    uidTraffic(
      'mAppUidStatsMap:\n uid rxBytes rxPackets txBytes txPackets\n 10001 1024 10 2048 20\n 10002 456 5 123 1\n',
      10001
    ),
    [1024, 2048]
  )
  assert.deepEqual(
    uidTraffic('2 wlan0 0x0 10001 0 1200 2 50 1\n3 wlan0 0x456 10001 0 100 1 99 1', 10001),
    [1200, 50]
  )
  assert.equal(uidTraffic('', 10001), undefined)
  assert.deepEqual(deviceTraffic('lo: 31 1 0 0 0 0 0 0 12\nwlan0: 1024 1 0 0 0 0 0 0 2048'), [1024, 2048])
  assert.deepEqual(trafficDelta([3 * mb, 8 * mb], [mb, 2 * mb], 2), { down: 1, up: 3, received: 2, sent: 6 })
  assert.deepEqual(trafficDelta([0, 2], [1, 2], 1), {})
})
test('performance counts only new frames and uses each frame budget, excluding flagged frames', () => {
  const head = 'Stats since: 20ns\nTotal frames rendered: '
  const raw = '\nFlags,IntendedVsync,FrameInterval,FrameCompleted,\n0,1,16666667,20000001,\n'
  const a = frameSnapshot(head + '1' + raw)
  const b = frameSnapshot(
    head +
      '5' +
      raw +
      '0,100000000,8333333,110000000,\n0,200000000,16666667,240000000,\n1,300000000,16666667,1000000000,\n0,400000000,16666667,1200000000,\n'
  )
  assert.deepEqual(frameDelta(b, a, 2), { fps: 2, frames: 3, slow: 3, jank: 2, severe: 1 })
  assert.deepEqual(frameDelta(b, b, 1), { fps: 0, frames: 0, slow: 0, jank: 0, severe: 0 })
  assert.deepEqual(frameDelta(a, b, 1), {})
  assert.deepEqual(frameDelta(b, undefined, 1), {})
  assert.deepEqual(frameDelta(frameSnapshot(head + '23'), frameSnapshot(head + '3'), 1), { fps: 20 })
})
test('performance exports complete rows, skips gaps in statistics and escapes HTML', () => {
  const points = [
    { time: 1000, pkg: 'dev.a', values: { cpu: 0 } },
    { time: 2000, values: {} },
    { time: 3000, pkg: 'dev.b', values: { cpu: 60 } }
  ]
  const stats = aggregate(points)
  assert.equal(stats.cpu.avg, 30)
  assert.equal(stats.cpu.min, 0)
  assert.equal(stats.cpu.max, 60)
  const data = {
    meta: {
      id: '1',
      name: 'A <script>',
      serial: 'phone',
      start: 1000,
      end: 3000,
      options: { mode: 'follow', interval: 1 }
    },
    points
  }
  assert.equal(JSON.parse(report(data, 'json')).points.length, 3)
  assert.equal(report(data, 'csv').trim().split('\n').length, 4)
  assert.match(report(data, 'html'), /dev\.b/)
  assert.match(report(data, 'html'), /<svg /)
  assert.doesNotMatch(report(data, 'html'), /A <script>/)
})
test('performance history survives restart, keeps every point and limits reads to its own records', async (t) => {
  const path = await mkdtemp(join(tmpdir(), 'hitools-perf-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  const db = performanceHistory(path)
  const run = db.start('demo', 'phone', { mode: 'device', interval: 1, groups: ['cpu'] })
  for (let i = 0; i < 150; i++) run.append({ time: i, values: { cpu: i } })
  run.stop('断开连接')
  const next = performanceHistory(path)
  const [saved] = await next.list()
  assert.equal(saved.count, 150)
  assert.equal((await next.read(saved.id)).points[149].values.cpu, 149)
  await assert.rejects(next.read('../other'))
  await next.remove(saved.id)
  assert.equal((await next.list()).length, 0)
})
test('performance controls avoid disabled probes and retain a paused recording on disconnect', async (t) => {
  const { perfSessions } = await import('../src/main/adb/perfSessions.ts')
  const dir = await mkdtemp(join(tmpdir(), 'hitools-perf-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const manager = perfSessions(dir)
  const commands = []
  const adb = {
    isCurrent: () => true,
    verifyTarget: async () => true,
    shell: async (cmd) => {
      commands.push(cmd)
      return '20 30\nMemTotal: 2048 kB\nMemAvailable: 1024 kB'
    }
  }
  let finish
  const once = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  const op = (action, config = '') =>
    manager.control(
      's',
      adb,
      () => [],
      (view) => {
        if (view.count) finish(view)
      },
      action,
      config
    )
  let result = once()
  op('watch', JSON.stringify({ mode: 'device', interval: 1, groups: ['memory'] }))
  assert.equal((await result).points[0].values.memory, 1)
  result = once()
  op('record')
  await result
  const paused = op('pause')
  assert.ok(paused.recording)
  op('hide')
  manager.close('s')
  const [meta] = await manager.history.list()
  assert.equal(meta.count, 1)
  assert.match(meta.reason, /断开/)
  assert.doesNotMatch(commands.join('\n'), /netstats|SurfaceFlinger|cpu\/|thermalservice|dumpsys battery/)
})

test('performance normalizes vendor battery units, missing memory and CPU sensors', async () => {
  const { metrics } = await import('../src/main/adb/protocol.ts')
  const p = metrics(
    '9 2\nMemTotal: 1000 kB\nMemAvailable: 1100 kB\nlevel: 80\nscale: 200\nvoltage: 4170000\ntemperature: 32600\nTemperature{mValue=42.5, mType=0, mName=soc-0, mStatus=0}'
  )
  assert.equal(p.level, 40)
  assert.equal(p.temperature, 32.6)
  assert.equal(p.voltage, 4.17)
  assert.equal(p.cpuTemperature, 42.5)
  assert.ok(Number.isNaN(p.used))
  const v = metrics('1 2\nvoltage: 4.13\ntemperature: 33.5\nlevel: -1')
  assert.equal(v.voltage, 4.13)
  assert.equal(v.temperature, 33.5)
  assert.ok(Number.isNaN(v.level))
})
test('performance recognizes reordered BPF columns and alternate meminfo summaries', () => {
  assert.deepEqual(
    uidTraffic('mAppUidStatsMap:\n uid rxPackets rxBytes txPackets txBytes\n 10001 9 1024 20 2048', 10001),
    [1024, 2048]
  )
  assert.deepEqual(
    memoryDetails([
      'Native Heap   300 200\nDalvik Heap   120 90\nTOTAL 3000 2000\n TOTAL PSS : 3,072 kB\n Java Heap : 1,024 kB\nNative Heap : 2,048 kB'
    ]),
    { pss: 3, java: 1, native: 2 }
  )
})
test('performance uses display period for legacy frames and ignores stale or duplicated windows', () => {
  const raw = 'Flags,IntendedVsync,FrameCompleted,\n0,1,10000001,\n'
  const start = frameSnapshot(raw, 8333333)
  const next = frameSnapshot(raw + '0,20000000,38000000,\n0,20000000,21000000,\n', 8333333)
  assert.deepEqual(frameDelta(next, start, 1), { fps: 1, frames: 1, slow: 1, jank: 1, severe: 0 })
  assert.deepEqual(frameDelta(next, frameSnapshot(''), 1), {})
})
test('performance uses weighted aggregate CPU when core windows differ and skips reset counters', async () => {
  const { rates } = await import('../src/shared/perfRates.ts')
  const { metrics } = await import('../src/main/adb/protocol.ts')
  const a = metrics('10\ncpu 100 0 0 100\ncpu0 50 0 0 50\ncpu1 50 0 0 50')
  const b = metrics('11\ncpu 180 0 0 120\ncpu0 130 0 0 50\ncpu1 50 0 0 70')
  assert.equal(rates(b, a).cpu.cpu, 80)
  assert.deepEqual(rates(a, b).cpu, {})
})

test('performance samples CPU across intervals, caches verified owners and invalidates on PID change', async () => {
  const { perfProcesses } = await import('../src/main/adb/perfProcesses.ts')
  let calls = 0
  const reader = perfProcesses(
    async () => {
      calls++
      return 'package:dev.a uid:10001'
    },
    async () => {
      throw Error('unexpected fallback')
    }
  )
  const next = (pid, t, elapsed) =>
    reader.read(
      'PID UID USER RSS TIME+ NAME\n' +
        pid +
        ' 10001 u0_a1 4096 ' +
        t +
        ' dev.a\n12 110001 u1_a1 1024 0:01.00 dev.a',
      '0',
      'dev.a',
      true,
      elapsed
    )
  const a = await next(5, '0:59.20', 10)
  assert.equal(a.length, 1)
  assert.equal(a[0].cpu, undefined)
  assert.equal(a[0].pkg, 'dev.a')
  assert.equal((await next(5, '1:01.70', 12))[0].cpu, 125)
  assert.equal(calls, 1)
  assert.equal((await next(6, '0:01.50', 13))[0].cpu, undefined)
  assert.equal(calls, 2)
  assert.equal((await next(6, '0:00.01', 14))[0].cpu, undefined)
})
test('performance preserves sparse readings only until expiry, failed probes, or target changes', async () => {
  const { readingAt } = await import('../src/shared/performance.ts')
  const points = [
    { time: 0, pkg: 'dev.a', user: '0', values: { pss: 100, level: 50, cpu: 10 } },
    { time: 1000, pkg: 'dev.a', user: '0', values: {} }
  ]
  const view = { points, options: { interval: 1 } }
  assert.equal(readingAt(view, 'level'), 50)
  assert.equal(readingAt(view, 'pss'), 100)
  assert.equal(readingAt(view, 'cpu'), undefined)
  points[1].pkg = 'dev.b'
  assert.equal(readingAt(view, 'pss'), undefined)
  points[1].batteryRead = true
  assert.equal(readingAt(view, 'level'), undefined)
  points[1].batteryRead = false
  points[1].time = 9000
  assert.equal(readingAt(view, 'level'), undefined)
})
test('performance backs off on slow devices and repeated errors then returns to normal cadence', async () => {
  const { sampleDelay } = await import('../src/main/adb/perfSessions.ts')
  assert.equal(sampleDelay(1, 100, 0), 900)
  assert.ok(sampleDelay(1, 1200, 0) >= 250)
  assert.equal(sampleDelay(1, 50, 8), 8000)
  assert.equal(sampleDelay(2, 100, 0), 1900)
})
test('performance combines application probes without accepting stale PID or cross-user data', async () => {
  const { appProbe } = await import('../src/main/adb/perfProbe.ts')
  const calls = []
  const read = appProbe(async (cmd) => {
    calls.push(cmd)
    return '__NET__\nmAppUidStatsMap:\n uid rxBytes rxPackets txBytes txPackets\n 10001 500 1 1000 2\n__MEM42__\n** MEMINFO in pid 42 [dev.b] **\nTOTAL PSS: 100\n__PROFILE__\n0'
  })
  const rows = [{ pid: 42, name: 'dev.a', uid: '10001' }]
  const r = await read(rows, '0', undefined, true, true)
  assert.equal(calls.length, 1)
  assert.match(calls[0], /dumpsys meminfo -s 42/)
  assert.doesNotMatch(calls[0], /gfxinfo/)
  assert.deepEqual(r.memory, {})
  assert.deepEqual(r.traffic, [500, 1000])
  await assert.rejects(read(rows, '10', undefined, true, true), /用户已切换/)
})
test('performance cancels further reads during pause and batches device network with CPU', async () => {
  const { sampler } = await import('../src/main/adb/perfSampler.ts')
  const calls = []
  let resolve
  const adb = {
    verifyTarget: async () => {},
    shell: async (cmd) => {
      calls.push(cmd)
      if (calls.length === 1)
        return '1 2\ncpu 10 0 0 30\nlevel: 90\n__PERF_NET__\nwlan0: 100 1 1 1 1 1 1 1 100'
      return '2 3\ncpu 40 0 0 100\n__PERF_NET__\nwlan0: 1124 1 1 1 1 1 1 1 100'
    }
  }
  const reader = sampler(adb, () => [], {
    mode: 'device',
    groups: ['battery', 'network', 'cpu'],
    interval: 1
  })
  assert.equal((await reader.sample()).values.level, 90)
  const point = await reader.sample()
  assert.equal(point.values.level, undefined)
  assert.equal(point.values.cpu, 30)
  assert.equal(point.values.down, 1)
  assert.equal(calls.length, 2)
  assert.doesNotMatch(calls[1], /sleep|thermalservice|battery|gfxinfo|SurfaceFlinger/)
  adb.verifyTarget = () =>
    new Promise((r) => {
      resolve = r
    })
  const next = reader.sample()
  reader.cancel()
  resolve()
  await assert.rejects(next, /停止采样/)
  assert.equal(calls.length, 2)
})
test('performance avoids attributing a work profile activity to the same personal package', async () => {
  const { metrics } = await import('../src/main/adb/protocol.ts')
  assert.equal(
    metrics('50 3\n__USER__0\ntopResumedActivity=ActivityRecord{ab u10 dev.a/.Main}').foreground,
    ''
  )
})
test('performance falls back on devices without precise CPU counters or package filters', async () => {
  const { perfProcesses } = await import('../src/main/adb/perfProcesses.ts')
  const rows = [{ pid: 10, uid: '10001', pkg: 'dev.a', cpu: 8 }]
  const fallback = async () => rows
  const ps = 'PID UID USER RSS TIME+ NAME\n10 10001 u0_a1 100 0:10.50 dev.a'
  const probe = perfProcesses(async () => '', fallback)
  assert.equal(await probe.read(ps, '0', 'dev.a', true, 50), rows)
  assert.equal(probe.command('dev.a'), '')
  assert.equal(await probe.read('', '0', 'dev.a', false, 51), rows)
})
