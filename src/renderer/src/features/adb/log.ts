import type { LogcatEntry } from '../../../../shared/adb'

// Some Android builds make logcat -T exclusive. Avoid floating-point loss at epoch scale.
export function resumeTime(stamp: string) {
  const [seconds, nanos] = stamp.split('.').map(Number)
  if (nanos === 0) return seconds ? seconds - 1 + '.999999999' : stamp
  return seconds + '.' + String(nanos - 1).padStart(9, '0')
}

export function logRow(entry: LogcatEntry, id: number, pkg?: string) {
  const { seconds, nanos, pid, tid, level, tag, message } = entry
  const date = new Date(seconds * 1000 + Math.floor(nanos / 1000000))
  const day = [date.getMonth() + 1, date.getDate()].map(two).join('-')
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join(':')
  const stamp = day + ' ' + time + '.' + String(date.getMilliseconds()).padStart(3, '0')
  const raw = [stamp, pid.padStart(5), tid.padStart(5), level, tag + ':', message].join(' ')
  return { ...entry, id, pkg, date, raw }
}

function two(n: number) {
  return String(n).padStart(2, '0')
}
