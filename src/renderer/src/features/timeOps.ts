import { Temporal } from '@js-temporal/polyfill'
export const bj = 'Asia/Shanghai'
export const ms = '毫秒 (ms)',
  sec = '秒 (s)',
  auto = '自动识别'
export function detect(value: string) {
  return value.trim().replace(/^[+-]/, '').length > 10 ? ms : sec
}
export function epoch(value: string, unit = auto) {
  if (!/^[+-]?\d+$/.test(value.trim())) throw Error('请输入有效的整数时间戳')
  const millis = Number(value) * ((unit === auto ? detect(value) : unit) === sec ? 1000 : 1)
  if (!Number.isSafeInteger(millis) || Math.abs(millis) > 8640000000000000)
    throw Error('时间戳超出可转换范围')
  return millis
}
export function zoned(n: number, zone: string) {
  return Temporal.Instant.fromEpochMilliseconds(n).toZonedDateTimeISO(zone)
}
export function wall(n: number, zone = bj) {
  const z = zoned(n, zone)
  const date = z.toPlainDateTime()
  const repeat =
    date.toZonedDateTime(zone, { disambiguation: 'earlier' }).offset !==
    date.toZonedDateTime(zone, { disambiguation: 'later' }).offset
  return (
    date.toString({ smallestUnit: n % 1000 ? 'millisecond' : 'second' }).replace('T', ' ') +
    (repeat ? z.offset : '')
  )
}
export function parse(s: string, zone: string) {
  const text = s.trim().replace(' ', 'T')
  if (
    !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?)?(?:Z|[+-]\d\d:\d\d)?$/.test(
      text
    )
  )
    throw Error('请输入有效的日期或时间')
  const value = text.replace(/Z$/, '+00:00')
  try {
    return Temporal.ZonedDateTime.from(value + '[' + zone + ']', { disambiguation: 'reject' })
      .epochMilliseconds
  } catch (error) {
    const local = Temporal.PlainDateTime.from(value)
    const earlier = local.toZonedDateTime(zone, { disambiguation: 'earlier' })
    const later = local.toZonedDateTime(zone, { disambiguation: 'later' })
    if (!earlier.toPlainDateTime().equals(local)) throw Error('该时区在此时拨快了时钟，请选择其他时间')
    if (/[+-]\d\d:\d\d$/.test(value)) throw Error('输入的 UTC 偏移量与所选时区不符')
    if (earlier.offset !== later.offset)
      throw Error('该时间出现两次，请在末尾加上 ' + earlier.offset + ' 或 ' + later.offset)
    throw error
  }
}
export function timestamp(value: number, unit: string) {
  return String(unit === ms ? value : Math.floor(value / 1000))
}
export function calculate(run: () => string) {
  try {
    return { value: run(), error: false }
  } catch (e) {
    return { value: e instanceof RangeError ? '请输入有效的日期或时间' : (e as Error).message, error: true }
  }
}

export function shiftAmount(text: string) {
  if (!/^\+?\d+$/.test(text.trim())) throw Error('请输入非负整数')
  const value = Number(text)
  if (!Number.isSafeInteger(value)) throw Error('偏移量超出可计算范围')
  return value
}
export function convertBatch(input: string) {
  return input
    .split(/\r\n?|\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((raw) => ({ raw, ...calculate(() => wall(epoch(raw))) }))
}
export function batchText(rows: ReturnType<typeof convertBatch>) {
  return rows.map((row) => (row.error ? '失败（' + row.raw + '）' : row.value)).join('\n')
}
