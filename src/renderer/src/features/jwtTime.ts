const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'short',
  timeStyle: 'medium'
})
const second = 1000000000n
export function numericDate(raw?: string) {
  if (raw === undefined) return { display: '—' }
  const invalid = { display: '时间格式错误' }
  // Work from the original JSON number. JS numbers round modern timestamps before the ninth decimal.
  const parts = /^(-?)(\d+)(?:\.(\d+))?(?:[Ee]([+-]?\d+))?$/.exec(raw)
  if (!parts) return invalid
  const [, sign, integer, fraction = '', exp = '0'] = parts
  const digits = (integer + fraction).replace(/^0+/, '')
  const significant = digits.replace(/0+$/, '')
  const shift = digits ? 9 + Number(exp) - fraction.length + digits.length - significant.length : 0
  if (shift < 0 || significant.length + shift > 26) return invalid
  const nanos = BigInt(significant || '0') * 10n ** BigInt(shift) * (sign ? -1n : 1n)
  const rest = ((nanos % second) + second) % second
  const millis = Number((nanos - rest) / second) * 1000
  if (!Number.isFinite(new Date(millis).getTime())) return invalid
  const suffix = rest ? '.' + String(rest).padStart(9, '0').replace(/0+$/, '').padEnd(3, '0') : ''
  return { nanos, display: formatter.format(millis) + suffix }
}
function remaining(delta: bigint) {
  const s = (delta + second - 1n) / second
  return (
    (s >= 86400n ? s / 86400n + ' 天 ' : '') +
    ((s / 3600n) % 24n) +
    ' 小时 ' +
    ((s / 60n) % 60n) +
    ' 分 ' +
    (s % 60n) +
    ' 秒'
  )
}
export function timeStatus(times: Record<string, ReturnType<typeof numericDate>>, nowMs: number) {
  const start = times.nbf.nanos,
    end = times.exp.nanos,
    now = BigInt(nowMs) * 1000000n
  if (
    [times.exp, times.nbf].some((t) => t.display === '时间格式错误') ||
    (start !== undefined && end !== undefined && start >= end)
  )
    return '时间异常，请检查 nbf 和 exp'
  if (end !== undefined && end <= now) return '已过期'
  if (start !== undefined && start > now) return '尚未生效  ·  距生效 ' + remaining(start - now)
  return end === undefined ? '未设置过期时间（exp）' : '未过期  ·  剩余 ' + remaining(end - now)
}
