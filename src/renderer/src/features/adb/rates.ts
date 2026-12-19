import type { Sample } from '../../../../shared/adb'
export function rates(next: Sample, prev: Sample) {
  const cpu: Record<string, number> = {}
  for (const core of next.cpu) {
    const before = prev.cpu.find((c) => c.id === core.id)
    if (!before || core.total <= before.total) continue
    const busy = 1 - (core.idle - before.idle) / (core.total - before.total)
    cpu[core.id] = Math.round(Math.min(1, Math.max(0, busy)) * 100)
  }
  const elapsed = next.uptime - prev.uptime
  const fps =
    elapsed > 0 &&
    next.foreground === prev.foreground &&
    next.frames !== undefined &&
    prev.frames !== undefined &&
    next.frames >= prev.frames
      ? Math.round((next.frames - prev.frames) / elapsed)
      : NaN
  return { cpu, fps }
}
