import {
  aggregate,
  defaults,
  groupLabels,
  nameOf,
  type PerfView,
  type PerfOptions,
  type Point
} from '../../shared/performance.ts'
import { performanceHistory } from './perfHistory.ts'
import { sampler, type ProcessList } from './perfSampler.ts'
import type { client } from './client'
import { packageId } from './protocol.ts'
type Device = ReturnType<typeof client>
function checked(raw: string): PerfOptions {
  const o = JSON.parse(raw)
  if (
    !o ||
    !['device', 'app', 'follow'].includes(o.mode) ||
    ![1, 2, 5].includes(o.interval) ||
    !Array.isArray(o.groups) ||
    !o.groups.length ||
    !o.groups.every((g: unknown) => typeof g === 'string' && Object.hasOwn(groupLabels, g)) ||
    (o.mode === 'app' && (!/^\d+$/.test(o.user) || (!o.process && !o.pkg))) ||
    (o.pkg != null && (typeof o.pkg !== 'string' || !packageId.test(o.pkg))) ||
    (o.label != null && typeof o.label !== 'string') ||
    (o.process && typeof o.process.identity !== 'string')
  )
    throw Error('监控参数无效')
  return o
}
// Never spin back-to-back ADB commands on a slow transport. Resume the requested
// cadence after a healthy sample, with bounded backoff for repeated read errors.
export function sampleDelay(interval: number, elapsed: number, errors: number) {
  const rest = Math.min(2000, elapsed * 0.25)
  const retry = errors ? Math.min(8000, 500 * 2 ** Math.min(errors - 1, 4)) : 0
  return Math.max(interval * 1000 - elapsed, rest, retry)
}
export function perfSessions(dir: string) {
  const history = performanceHistory(dir)
  type Send = (view: PerfView) => void
  function session(serial: string, adb: Device, processes: ProcessList, send: Send) {
    let view: PerfView = { options: defaults, paused: false, count: 0, points: [], stats: {} }
    let active = false,
      disposed = false,
      running = false,
      errors = 0,
      revision = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let reader = sampler(adb, processes, view.options)
    let record: ReturnType<typeof history.start> | undefined
    function invalidate(clear = false) {
      revision++
      errors = 0
      clearTimeout(timer)
      reader.cancel()
      if (!disposed) reader = sampler(adb, processes, view.options)
      if (clear) {
        view = {
          options: view.options,
          points: [],
          stats: {},
          count: 0,
          paused: view.paused,
          recording: record?.meta
        }
      }
    }
    function finish(reason?: string) {
      const run = record
      record = undefined
      view.recording = undefined
      if (run)
        try {
          run.stop(reason)
        } catch (e) {
          view.error = '保存性能记录失败 ' + String(e)
        }
    }
    const enabled = () => !disposed && !view.paused && (active || record)
    async function poll() {
      if (!enabled() || running) return
      running = true
      const token = revision,
        begin = performance.now()
      const current = reader
      try {
        let point: Point
        let failed = false
        try {
          point = await current.sample()
        } catch (error) {
          failed = true
          current.reset()
          point = {
            time: Date.now(),
            values: {},
            note: error instanceof Error ? error.message : String(error)
          }
        }
        if (token !== revision || disposed || !adb.isCurrent()) return
        errors = failed ? errors + 1 : 0
        const last = view.points.at(-1)
        if (view.options.mode === 'follow' && last && (last.pkg !== point.pkg || last.user !== point.user)) {
          view.points = []
          view.stats = {}
        }
        view.points.push(point)
        if (view.points.length > 120) view.points.shift()
        view.count++
        aggregate([point], view.stats)
        if (record) {
          try {
            record.append(point)
          } catch (e) {
            finish('写入中断')
            view.error = '性能记录写入失败 ' + String(e)
          }
        }
        if (active || view.error) send(view)
      } finally {
        running = false
        if (enabled())
          timer = setTimeout(
            poll,
            token === revision ? sampleDelay(view.options.interval, performance.now() - begin, errors) : 0
          )
      }
    }
    function control(op: string, raw: string) {
      if (op === 'hide') {
        active = false
        if (!record) invalidate()
        return view
      }
      if (op === 'watch' || op === 'configure') {
        active = true
        if (record) return view
        if (raw) {
          view.options = checked(raw)
          view.paused = false
          invalidate(true)
        }
      } else if (op === 'pause' || op === 'resume') {
        view.paused = op === 'pause'
        invalidate()
      } else if (op === 'clear' && !record) invalidate(true)
      else if (op === 'record' && !record) {
        record = history.start(nameOf(view.options), serial, view.options)
        view.paused = false
        invalidate(true)
      } else if (op === 'stop' && record) {
        finish()
        invalidate()
      } else throw Error('监控状态已变化，请重试')
      clearTimeout(timer)
      if (op === 'record' || op === 'stop' || op === 'pause' || op === 'resume') send(view)
      void poll()
      return view
    }
    return {
      control,
      dispose() {
        disposed = true
        invalidate()
        finish('设备或监控会话已断开')
      }
    }
  }
  const sessions = new Map<string, ReturnType<typeof session>>()
  function close(serial: string) {
    sessions.get(serial)?.dispose()
    sessions.delete(serial)
  }
  return {
    history,
    close,
    reset() {
      for (const id of sessions.keys()) close(id)
    },
    control(serial: string, adb: Device, processes: ProcessList, send: Send, op: string, raw: string) {
      let s = sessions.get(serial)
      if (!s) {
        s = session(serial, adb, processes, send)
        sessions.set(serial, s)
      }
      return s.control(op, raw)
    }
  }
}
