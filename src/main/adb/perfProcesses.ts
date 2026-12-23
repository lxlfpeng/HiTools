import { packageId, processes, quote } from './protocol.ts'
import type { ProcessRow } from '../../shared/adb'

export type ProcessList = (user: string, monitor: boolean) => Promise<ProcessRow[]>
type Shell = (cmd: string) => Promise<string>

// TIME+ is cumulative process CPU time to centiseconds. Plain TIME has too little precision.
function cpuTime(value: string) {
  const parts = value.match(/^(?:(\d+):)?(\d+):([0-5]\d\.\d+)$/)
  return parts ? Number(parts[1] ?? 0) * 3600 + Number(parts[2]) * 60 + Number(parts[3]) : NaN
}

export function perfProcesses(shell: Shell, fallback: ProcessList) {
  let retry = 0
  let owner: { target: string; uid: string; expires: number } | undefined
  let last: { time: number; times: Map<string, number> } | undefined

  function command(pkg?: string) {
    if (performance.now() < retry) return ''
    const filter = pkg && packageId.test(pkg) ? ' | grep -F -e PID -e ' + quote(pkg) : ''
    return '; echo __PERF_PS__; ps -A -w -o PID,UID,USER,RSS,TIME+,NAME 2>/dev/null' + filter + '; true'
  }
  function reset() {
    last = undefined
    owner = undefined
  }
  async function read(raw: string, user: string, pkg: string | undefined, cpu: boolean, time: number) {
    if (!/^\s*PID\s+UID\s+USER\s+RSS\s+TIME\+\s+NAME\b/m.test(raw)) {
      if (performance.now() >= retry) retry = performance.now() + 60000
      reset()
      return fallback(user, cpu)
    }
    const rows = processes(raw, '', user).filter((r) =>
      pkg ? r.name.split(':')[0] === pkg && Math.floor(Number(r.uid) / 100000) === Number(user) : true
    )
    if (cpu && rows.length && rows.every((r) => !Number.isFinite(cpuTime(r.time)))) {
      retry = performance.now() + 60000
      reset()
      return fallback(user, true)
    }
    if (cpu) {
      const times = new Map<string, number>()
      for (const row of rows) {
        const current = cpuTime(row.time)
        const before = last?.times.get(row.identity)
        if (last && time > last.time && before != null && current >= before) {
          row.cpu = Math.round(((current - before) * 1000) / (time - last.time)) / 10
        }
        times.set(row.identity, current)
      }
      last = { time, times }
    }
    if (!pkg || !packageId.test(pkg) || !rows.length) {
      owner = undefined
      return rows
    }
    // Bind the short-lived owner cache to both the Android user and the exact process set.
    const target =
      user +
      ':' +
      rows
        .map((row) => row.identity)
        .sort()
        .join(',')
    if (owner?.target !== target || performance.now() >= owner.expires) {
      const data = await shell('pm list packages -U --user ' + user + ' ' + quote(pkg))
      const uid = data
        .split(/\r?\n/)
        .map((s) => s.trim().match(/^package:(\S+)\s+uid:(\d+)$/))
        .find((m) => m?.[1] === pkg)?.[2]
      if (!uid) {
        // Some package managers ignore or reject the trailing package filter.
        retry = performance.now() + 30000
        reset()
        return fallback(user, cpu)
      }
      owner = { target, uid, expires: performance.now() + 30000 }
    }
    for (const row of rows) if (row.uid === owner.uid) row.pkg = pkg
    return rows
  }
  return { command, read, reset }
}
