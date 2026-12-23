import type { Sample } from './adb'

function frameRate(next: Sample, prev?: Sample) {
  if (next.layerFrames) {
    // --latency is a rolling history, not the most recent second of frames.
    const elapsed = prev && next.foreground === prev.foreground ? next.uptime - prev.uptime : 0
    let best = NaN
    for (const { name, times } of next.layerFrames) {
      const last = prev?.layerFrames?.find((layer) => layer.name === name)?.times.at(-1)
      let fps = NaN
      if (elapsed > 0 && last != null && last >= times[0] && last <= times.at(-1)!) {
        fps = times.filter((t) => t > last).length / elapsed
      } else if (times.length > 1) {
        // First sample or the previous frame has already rolled out of the buffer.
        fps = ((times.length - 1) * 1e9) / (times.at(-1)! - times[0])
      }
      if (Number.isFinite(fps) && (!Number.isFinite(best) || fps > best)) best = fps
    }
    return Math.round(best)
  }
  if (!prev || next.uptime < prev.uptime) return NaN
  if (next.flips !== undefined) {
    if (prev.flips == null || next.flips < prev.flips || next.flipTime == null || prev.flipTime == null)
      return NaN
    const ms = next.flipTime - prev.flipTime
    return ms > 0 ? Math.round(((next.flips - prev.flips) * 1000) / ms) : NaN
  }
  const elapsed = next.uptime - prev.uptime
  return elapsed > 0 &&
    next.foreground === prev.foreground &&
    next.frames !== undefined &&
    prev.frames !== undefined &&
    next.frames >= prev.frames
    ? Math.round((next.frames - prev.frames) / elapsed)
    : NaN
}

export function rates(next: Sample, prev?: Sample) {
  const cpu: Record<string, number> = {}
  const loads: number[] = []
  for (const core of next.cpu) {
    let load = core.load
    if (load === undefined) {
      const before = prev?.cpu.find((c) => c.id === core.id)
      if (
        !before ||
        (prev && next.uptime < prev.uptime) ||
        core.total <= before.total ||
        core.idle < before.idle
      )
        continue
      const ticks = core.total - before.total
      load = (ticks - (core.idle - before.idle)) / ticks
    }
    if (!Number.isFinite(load) || load < 0 || load > 1) continue
    cpu[core.id] = Math.floor(load * 100)
    if (core.id !== 'cpu') loads.push(load)
  }
  if (cpu.cpu == null && loads.length)
    cpu.cpu = Math.floor((loads.reduce((a, b) => a + b, 0) / loads.length) * 100)
  return { cpu, fps: frameRate(next, prev) }
}
