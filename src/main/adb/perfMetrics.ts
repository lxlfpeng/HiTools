import type { Values } from '../../shared/performance'
export function memoryDetails(dumps: string[]): Values {
  const values: Values = {}
  if (!dumps.length) return values
  const fields = {
    pss: /^\s*TOTAL\s+PSS\s*:\s*([\d,]+)/im,
    java: /^\s*Java Heap\s*:\s*([\d,]+)/im,
    native: /^\s*Native Heap\s*:\s*([\d,]+)/im,
    graphics: /^\s*Graphics\s*:\s*([\d,]+)/im
  }
  for (const k of Object.keys(fields) as (keyof typeof fields)[]) {
    const sizes = dumps.map((d) => {
      const match = d.match(fields[k]) ?? (k === 'pss' ? d.match(/^\s*TOTAL:?\s+([\d,]+)/im) : null)
      return Number(match?.[1].replaceAll(',', ''))
    })
    if (sizes.every(Number.isFinite)) values[k] = +(sizes.reduce((a, b) => a + b, 0) / 1024).toFixed(2)
  }
  return values
}
export type Traffic = [number, number]
export function uidTraffic(text: string, uid: number): Traffic | undefined {
  let total: Traffic | undefined
  let bpf = false,
    rx = 1,
    tx = 3
  for (const line of text.split('\n')) {
    if (line.trim() === 'mAppUidStatsMap:') {
      bpf = true
      continue
    }
    const row = line.trim().split(/\s+/)
    if (bpf) {
      if (row[0].toLowerCase() === 'uid') {
        const names = row.map((v) => v.toLowerCase().replaceAll('_', ''))
        rx = names.indexOf('rxbytes')
        tx = names.indexOf('txbytes')
        continue
      }
      if (!/^\d+$/.test(row[0])) bpf = false
      else if (+row[0] === uid && /^\d+$/.test(row[rx]) && /^\d+$/.test(row[tx])) return [+row[rx], +row[tx]]
    }
    if (
      /^\d+$/.test(row[0]) &&
      /^0x0+$/.test(row[2]) &&
      +row[3] === uid &&
      row[1] !== 'lo' &&
      row.length >= 9 &&
      /^\d+$/.test(row[5]) &&
      /^\d+$/.test(row[7])
    ) {
      total ??= [0, 0]
      total[0] += +row[5]
      total[1] += +row[7]
    }
  }
  return total
}
export function deviceTraffic(text: string): Traffic | undefined {
  let total: Traffic | undefined
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*([\w.-]+):\s*([\d\s]+)$/)
    if (!match || /^(lo|dummy\d+|ifb\d+|tun\d+)$/.test(match[1])) continue
    const cols = match[2].trim().split(/\s+/)
    if (cols.length < 9) continue
    total ??= [0, 0]
    total[0] += +cols[0]
    total[1] += +cols[8]
  }
  return total
}
export function trafficDelta(next: Traffic, prev: Traffic, seconds: number): Values {
  const received = (next[0] - prev[0]) / 1024,
    sent = (next[1] - prev[1]) / 1024
  if (!(received >= 0 && sent >= 0 && seconds > 0)) return {}
  return { down: received / seconds, up: sent / seconds, received, sent }
}
export function frameSnapshot(dump: string, displayPeriod = 16666667) {
  const frames = new Map<number, { duration: number; budget: number }>()
  let fields: string[] = []
  let needsPeriod = false
  for (const raw of dump.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('Flags,')) {
      fields = line.split(',').map((v) => v.trim())
      continue
    }
    if (!fields.length || !line.startsWith('0,')) continue
    const parts = line.split(',')
    const read = (key: string) => Number(parts[fields.indexOf(key)])
    const start = read('IntendedVsync'),
      end = read('FrameCompleted')
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= 0 || end <= start) continue
    const interval = read('FrameInterval')
    const valid = interval >= 2e6 && interval <= 1e8
    if (!valid) needsPeriod = true
    const budget = valid ? interval : displayPeriod
    // Several windows can share the same vsync. Count it once, retaining the longest frame.
    if ((frames.get(start)?.duration ?? 0) < end - start) frames.set(start, { duration: end - start, budget })
  }
  const total = Number(dump.match(/^Total frames rendered:\s*(\d+)/m)?.[1])
  return {
    total,
    needsPeriod,
    since: dump.match(/^Stats since:\s*(\d+)/m)?.[1],
    frames,
    last: Math.max(0, ...frames.keys())
  }
}
type Snapshot = ReturnType<typeof frameSnapshot>
export function frameDelta(a: Snapshot, b: Snapshot | undefined, seconds: number): Values {
  if (!b || a.since !== b.since || seconds <= 0 || a.total < b.total) return {}
  const result: Values = {}
  if (Number.isFinite(a.total - b.total)) result.fps = +((a.total - b.total) / seconds).toFixed(1)
  if (b.last && a.last >= b.last) {
    let frames = 0,
      slow = 0,
      jank = 0,
      severe = 0
    for (const [start, f] of a.frames) {
      if (start <= b.last) continue
      frames++
      if (f.duration > f.budget) slow++
      if (f.duration > 2 * f.budget) jank++
      if (f.duration >= 700e6) severe++
    }
    result.fps ??= +(frames / seconds).toFixed(1)
    Object.assign(result, { frames, slow, jank, severe })
  }
  return result
}
