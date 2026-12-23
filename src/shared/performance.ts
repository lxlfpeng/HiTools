export const groupLabels = {
  cpu: 'CPU',
  memory: '内存',
  heap: '内存详情',
  frames: '帧率与卡顿',
  network: '网络流量',
  battery: '温度与电量'
}
export type Group = keyof typeof groupLabels
export const measurements = {
  cpu: ['CPU', '%'],
  rss: ['RSS', 'MiB'],
  memory: ['已用内存', 'MiB'],
  percent: ['内存使用率', '%'],
  fps: ['FPS', 'fps'],
  frames: ['有效帧', '帧'],
  slow: ['慢帧', '帧'],
  jank: ['卡顿', '次'],
  severe: ['严重卡顿', '次'],
  ratio: ['卡顿率', '%'],
  pss: ['PSS', 'MiB'],
  java: ['Java Heap', 'MiB'],
  native: ['Native Heap', 'MiB'],
  graphics: ['Graphics', 'MiB'],
  down: ['下载速度', 'KiB/s'],
  up: ['上传速度', 'KiB/s'],
  received: ['下载增量', 'KiB'],
  sent: ['上传增量', 'KiB'],
  temperature: ['电池温度', '°C'],
  cpuTemp: ['CPU 温度', '°C'],
  level: ['电量', '%'],
  voltage: ['电压', 'V'],
  pidCpu: ['进程 CPU', '%'],
  pidRss: ['进程 RSS', 'MiB']
} as const
export type Metric = keyof typeof measurements
export type Values = Partial<Record<Metric, number>>
export interface PerfOptions {
  mode: 'device' | 'app' | 'follow'
  pkg?: string
  user?: string
  label?: string
  process?: { identity: string; name: string; pid: number; uid?: string }
  interval: number
  groups: Group[]
}
export const defaults: PerfOptions = {
  mode: 'device',
  interval: 1,
  groups: Object.keys(groupLabels) as Group[]
}
export interface Point {
  time: number
  pkg?: string
  user?: string
  source?: string
  note?: string
  values: Values
  cores?: { id: string; mhz?: number; load?: number }[]
  uptime?: number
  processes?: number
  batteryRead?: boolean
  heapRead?: boolean
}
export type Summary = Partial<
  Record<Metric, { min: number; max: number; sum: number; avg: number; count: number }>
>
export interface PerfMeta {
  id: string
  name: string
  serial: string
  start: number
  end?: number
  reason?: string
  count: number
  options: PerfOptions
}
export interface Recording {
  meta: PerfMeta
  points: Point[]
}
export interface PerfView {
  options: PerfOptions
  points: Point[]
  stats: Summary
  count: number
  paused: boolean
  recording?: PerfMeta
  error?: string
}
// Only the live display carries sparse readings forward. Statistics and exports use raw samples.
export function readingAt(view: PerfView, key: Metric, index = view.points.length - 1) {
  const point = view.points[index]
  if (!point) return
  const heap = ['pss', 'native', 'java', 'graphics'].includes(key)
  const battery = ['temperature', 'level', 'voltage', 'cpuTemp'].includes(key)
  if (!heap && !battery) return point.values[key]
  for (let i = index; i >= 0; i--) {
    const p = view.points[i]
    if (point.time - p.time > Math.max(6500, view.options.interval * 2000)) break
    if (heap && (p.user !== point.user || p.pkg !== point.pkg || p.note)) break
    if (p.values[key] != null || (heap ? p.heapRead : p.batteryRead)) return p.values[key]
  }
}
export function aggregate(points: Point[], stats: Summary = {}) {
  for (const point of points)
    for (const [k, v] of Object.entries(point.values)) {
      if (!Number.isFinite(v)) continue
      const key = k as Metric
      const s = (stats[key] ??= { min: v, max: v, count: 0, sum: 0, avg: 0 })
      s.min = Math.min(s.min, v)
      s.max = Math.max(s.max, v)
      s.sum += v
      s.avg = s.sum / ++s.count
    }
  return stats
}
export function nameOf(o: PerfOptions) {
  return o.mode === 'device'
    ? '整机监控'
    : o.mode === 'follow'
      ? '跟随前台'
      : o.label || o.pkg || o.process?.name || '进程'
}
export const fmt = (v?: number) => (v == null || !Number.isFinite(v) ? '—' : String(+v.toFixed(2)))
export function duration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}
const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
function csv(v: string | number | undefined) {
  if (v == null) return ''
  if (typeof v === 'number') return String(v)
  const text = /^\s*[=+\-@]/.test(v) ? "'" + v : v
  return '"' + text.replaceAll('"', '""').replace(/[\r\n]/g, ' ') + '"'
}
export function trendPath(points: Point[], id: Metric, max: number) {
  let path = '',
    drawing = false
  const step = Math.max(1, Math.ceil(points.length / 500))
  for (let i = 0; i < points.length; i += step) {
    let v = points[i].values[id]
    if (step > 1)
      for (let j = i + 1; j < Math.min(i + step, points.length); j++) {
        const b = points[j].values[id]
        if (b != null) v = Math.max(v ?? b, b)
      }
    if (v == null) {
      if (!['pss', 'native', 'java', 'graphics', 'temperature', 'level', 'voltage', 'cpuTemp'].includes(id))
        drawing = false
      continue
    }
    const x = (i / Math.max(1, points.length - 1)) * 500
    const y = 67 - (Math.max(0, v) / max) * 62
    path += (drawing ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1) + 'h0.3'
    drawing = true
  }
  return path
}

export function report(data: Recording, format: 'csv' | 'json' | 'html') {
  const { meta, points } = data
  const stats = aggregate(points)
  if (format === 'json') return JSON.stringify({ ...data, stats }, null, 2)
  const keys = (Object.keys(measurements) as Metric[]).filter((k) => stats[k])
  const title = (k: Metric) => measurements[k].join(' / ')
  const columns = [
    '时间（UTC）',
    '设备',
    'Android 用户',
    '应用包名',
    '帧率来源',
    '说明',
    '进程数',
    'CPU 核心信息',
    ...keys.map(title)
  ]
  const rows = points.map((p) => [
    new Date(p.time).toISOString(),
    meta.serial,
    p.user,
    p.pkg,
    p.source,
    p.note,
    p.processes,
    p.cores ? JSON.stringify(p.cores) : '',
    ...keys.map((k) => p.values[k])
  ])
  if (format === 'csv') return '\ufeff' + [columns, ...rows].map((r) => r.map(csv).join(',')).join('\r\n')
  const table = (header: string[], body: (string | number | undefined)[][]) =>
    '<div><table><thead><tr>' +
    header.map((h) => '<th>' + escape(h) + '</th>').join('') +
    '</tr></thead><tbody>' +
    body
      .map(
        (r) =>
          '<tr>' +
          r.map((v) => '<td>' + escape(typeof v === 'number' ? fmt(v) : (v ?? '—')) + '</td>').join('') +
          '</tr>'
      )
      .join('') +
    '</tbody></table></div>'
  const totals: Metric[] = ['frames', 'jank', 'severe', 'slow', 'received', 'sent']
  const selected: Metric[] = ['cpu', 'memory', 'rss', 'pss', 'fps', 'jank', 'down', 'up', 'temperature']
  const charts = selected
    .filter((k) => stats[k])
    .map((k) => {
      const s = stats[k]!
      const color = k === 'jank' ? '#d25050' : k === 'fps' || k === 'up' ? '#118873' : '#266dd7'
      return `<section><strong>${title(k)}</strong><small>平均 ${fmt(s.avg)}　峰值 ${fmt(s.max)}</small>
      <svg viewBox="0 0 500 72" role="img" aria-label="${title(k)}">
      <path d="M0 5H500M0 36H500M0 67H500" stroke="#dae3ec"/>
      <path d="${trendPath(points, k, Math.max(0.01, s.max))}" fill="none" stroke="${color}" stroke-linecap="round" stroke-width="2"/></svg></section>`
    })
    .join('')
  return (
    `<!doctype html><html lang="zh"><meta charset="utf-8"><title>HiTools 性能报告</title>
    <style>
    body{font:14px system-ui;margin:4%;color:#223248;font-variant-numeric:tabular-nums}
    small{color:#456b99}section small{float:right}
    article{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:14px}
    section{border:1px solid #dae3ec;padding:14px;border-radius:8px;break-inside:avoid}
    svg{width:100%;margin-top:12px}div{overflow:auto;max-height:68vh}
    table{width:100%;border-collapse:collapse;white-space:nowrap}
    th,td{padding:9px 14px;border-bottom:1px solid #dfebf6;text-align:left}
    th{position:sticky;top:0;background:#edf3fb}tr:nth-child(even){background:#f8fafc}
    </style><body><small>HiTools　/　性能报告</small>
    <h1>${escape(meta.name)}</h1>
    <p>${escape(meta.serial)}　${new Date(meta.start).toLocaleString('zh-CN')}　时长 ${duration((meta.end ?? points.at(-1)?.time ?? meta.start) - meta.start)}　${points.length} 个采样点　${escape(meta.reason || '')}</p>
    <article>${charts}</article><h2>数据统计</h2>` +
    table(
      ['指标', '平均', '最小', '峰值', '累计', '有效样本'],
      keys.map((k) => {
        const s = stats[k]!
        return [title(k), s.avg, s.min, s.max, totals.includes(k) ? s.sum : undefined, s.count]
      })
    ) +
    '<p>缺失值不参与统计。慢帧超过一帧预算，卡顿超过两帧预算，严重卡顿达到 700 ms，三者可重叠。流量按 UID 或整机网络接口统计。</p><h2>采样明细</h2>' +
    table(columns, rows) +
    '</body></html>'
  )
}
