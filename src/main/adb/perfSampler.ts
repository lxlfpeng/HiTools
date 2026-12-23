import { frameDelta, frameSnapshot, deviceTraffic, trafficDelta, type Traffic } from './perfMetrics.ts'
import { appProbe } from './perfProbe.ts'
import { perfProcesses, type ProcessList } from './perfProcesses.ts'
import { metricsFor, packageId, quote } from './protocol.ts'
import { readPerformance, frameLayers, layerFrames } from './performance.ts'
import { rates } from '../../shared/perfRates.ts'
import type { PerfOptions, Point, Group, Values } from '../../shared/performance'
import type { Sample } from '../../shared/adb'
import type { client } from './client'
type Device = ReturnType<typeof client>
export type { ProcessList } from './perfProcesses.ts'

export function sampler(adb: Device, processes: ProcessList, options: PerfOptions) {
  const whole = options.mode === 'device'
  const has = (group: Group) => options.groups.includes(group)
  let cancelled = false
  function shell(cmd: string, timeout = 4500) {
    if (cancelled) return Promise.reject(Error('已停止采样'))
    return adb.shell(cmd, timeout)
  }
  const safe = (cmd: string) => shell(cmd).catch(() => '')
  const reader = perfProcesses(safe, processes)
  const probe = appProbe(shell)
  const display = { retry: 0 }
  let period = 16666667,
    checkPeriod = 0
  let device: Sample | undefined
  let key = '',
    lastMemory = 0,
    lastBattery = 0
  let previous: { snap: ReturnType<typeof frameSnapshot>; time: number } | undefined
  let traffic: { data: Traffic; time: number } | undefined
  const reset = () => {
    reader.reset()
    key = ''
    device = undefined
    previous = undefined
    traffic = undefined
    lastMemory = 0
    lastBattery = 0
  }
  function network(point: Point, data?: Traffic) {
    const time = point.uptime!
    if (data && traffic) Object.assign(point.values, trafficDelta(data, traffic.data, time - traffic.time))
    traffic = data ? { data, time } : undefined
  }
  function clearFrames() {
    previous = undefined
    device = undefined
  }
  async function frames(point: Point, pkg: string, raw: string) {
    let snap = frameSnapshot(raw, period)
    if (snap.needsPeriod && performance.now() >= checkPeriod) {
      const actual = parseInt(await safe('dumpsys SurfaceFlinger --latency 2>/dev/null | head -1'), 10)
      if (actual >= 2e6 && actual <= 1e8) {
        period = actual
        snap = frameSnapshot(raw, period)
      }
      checkPeriod = performance.now() + 10000
    }
    const time = Number(raw.match(/^Uptime:\s*(\d+)/m)?.[1]) || point.uptime! * 1000
    if (snap.last || Number.isFinite(snap.total)) {
      point.source = 'gfxinfo · 渲染帧'
      if (previous) {
        const values = frameDelta(snap, previous.snap, (time - previous.time) / 1000)
        if (values.frames) values.ratio = +(((values.jank ?? 0) * 100) / values.frames).toFixed(2)
        Object.assign(point.values, values)
      }
      previous = { snap, time }
      device = undefined
      return
    }
    previous = undefined
    const layers = frameLayers(await safe('dumpsys SurfaceFlinger --list'), pkg)
    if (!layers.length) return clearFrames()
    const frames = layerFrames(
      await safe(
        layers.map((l) => 'dumpsys SurfaceFlinger --latency ' + quote(l)).join('; echo __LAYER__; ')
      ),
      layers
    )
    if (frames) {
      const sample = {
        layerFrames: frames,
        foreground: pkg,
        uptime: time / 1000,
        cpu: [],
        level: NaN,
        total: NaN,
        used: NaN,
        voltage: NaN,
        temperature: NaN
      }
      point.source = 'SurfaceFlinger · 应用图层'
      if (device?.layerFrames) point.values.fps = rates(sample, device).fps
      device = sample
    } else clearFrames()
  }
  async function sample() {
    await adb.verifyTarget()
    const values: Values = {}
    const point: Point = { time: Date.now(), values }
    const battery = has('battery') && point.time - lastBattery >= 5000
    let processData = '',
      interfaces = ''
    const cmd = metricsFor(
      whole && has('cpu'),
      whole && has('memory'),
      battery,
      has('frames') || options.mode === 'follow',
      !device?.cpu.length
    )
    const extra = whole
      ? has('network')
        ? '; echo __PERF_NET__; cat /proc/net/dev 2>/dev/null; true'
        : ''
      : reader.command(options.pkg)
    const base = await readPerformance(
      async (command, timeout) => {
        if (command !== cmd) return shell(command, timeout)
        const raw = await shell(cmd + extra, 5000)
        const [body, other = ''] = raw.split(whole ? '__PERF_NET__' : '__PERF_PS__')
        if (whole) interfaces = other
        else processData = other
        return body
      },
      cmd,
      whole && has('frames'),
      display
    )
    if (cancelled) throw Error('已停止采样')
    if (!Number.isFinite(base.uptime)) throw Error('无法读取设备运行时间')
    const pkg = options.mode === 'app' ? options.pkg : base.foreground
    point.pkg = pkg
    point.user = base.user
    point.uptime = base.uptime
    if (battery) {
      point.batteryRead = true
      if (Number.isFinite(base.temperature)) values.temperature = base.temperature
      if (Number.isFinite(base.voltage)) values.voltage = base.voltage
      if (Number.isFinite(base.level)) values.level = base.level
      if (base.cpuTemperature != null) values.cpuTemp = base.cpuTemperature
      lastBattery = point.time
    }
    if (whole) {
      const usage = rates(base, device)
      const freshLayer =
        base.layerFrames &&
        (!device?.layerFrames || device.foreground !== base.foreground || device.user !== base.user)
      device = base
      if (has('cpu')) {
        values.cpu = usage.cpu.cpu
        point.cores = base.cpu
          .filter((c) => c.id !== 'cpu')
          .map((c) => ({ id: c.id, mhz: c.mhz, load: usage.cpu[c.id] }))
      }
      if (has('memory')) {
        values.memory = Math.round(base.used / 1024)
        values.percent = Math.round((base.used * 100) / base.total)
      }
      if (has('frames')) {
        if (!freshLayer) values.fps = usage.fps
        point.source =
          base.flips !== undefined
            ? 'SurfaceFlinger · 屏幕合成'
            : base.layerFrames
              ? 'SurfaceFlinger · 前台图层'
              : base.frames !== undefined
                ? 'gfxinfo · 前台估算'
                : undefined
      }
      if (has('network')) network(point, deviceTraffic(interfaces))
    } else {
      const user = base.user ?? (await adb.currentUser())
      point.user = user
      if (options.user && options.user !== user) {
        reset()
        point.note = 'Android 用户已切换，请重新选择应用'
        return point
      }
      if (!pkg && !options.process) {
        reset()
        point.note = '未识别到前台应用'
        return point
      }
      const rows = await reader.read(processData, user, pkg, has('cpu'), base.uptime)
      const pid = options.process
      const single = pid && rows.find((r) => r.identity === pid.identity)
      const group = pkg
        ? rows.filter((r) => r.pkg === pkg && (!pid || r.uid === pid.uid))
        : single
          ? [single]
          : []
      point.processes = group.length
      if (!group.length) {
        reset()
        point.note = pid ? '所选进程已退出或身份已变化' : '未检测到应用进程，正在等待应用启动…'
        return point
      }
      if (pid && !single) point.note = '所选进程已退出或身份已变化'
      const nextKey = [user, pkg, ...group.map((r) => r.identity).sort()].join(':')
      if (nextKey !== key) {
        clearFrames()
        traffic = undefined
        lastMemory = 0
        key = nextKey
      }
      if (has('cpu')) {
        if (group.every((r) => r.cpu != null)) values.cpu = +group.reduce((a, b) => a + b.cpu!, 0).toFixed(1)
        if (single) values.pidCpu = single.cpu
      }
      if (has('memory')) {
        values.rss = +(group.reduce((a, b) => a + b.rss, 0) / 1048576).toFixed(2)
        if (single) values.pidRss = +(single.rss / 1048576).toFixed(2)
      }
      const heap = has('heap') && point.time - lastMemory >= 3000
      const active = has('frames') && pkg && packageId.test(pkg) && base.foreground === pkg ? pkg : undefined
      const details = await probe(group, user, active, heap, has('network'))
      if (heap) {
        point.heapRead = true
        lastMemory = point.time
        Object.assign(values, details.memory)
      }
      if (has('network')) network(point, details.traffic)
      if (active && details.gfx != null) await frames(point, active, details.gfx)
      else clearFrames()
      if (
        (!details.verified || (active && device?.layerFrames)) &&
        !cancelled &&
        (await adb.currentUser()) !== user
      )
        throw Error('Android 用户已切换，请重新选择应用')
    }
    point.values = Object.fromEntries(Object.entries(values).filter(([, v]) => Number.isFinite(v)))
    return point
  }
  return {
    sample,
    reset,
    cancel: () => {
      cancelled = true
    }
  }
}
