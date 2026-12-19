import type { Device, Entry, Package, ProcessRow, Sample } from '../../shared/adb'

export const packageId = /^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*$/

export function devices(output: string): Device[] {
  const rows: Device[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(
      /^(\S+)\s+(device|unauthorized|offline|no permissions|recovery|sideload|bootloader|authorizing)\b/
    )
    if (m)
      rows.push({
        serial: m[1],
        state: m[2],
        model: line.match(/\bmodel:(\S+)/)?.[1].replaceAll('_', ' ') || m[1]
      })
  }
  return rows
}

export function remotePath(path: string, allowRoot = false) {
  if (!path.startsWith('/') || /[\0\r\n]/.test(path) || path.split('/').some((p) => p === '.' || p === '..'))
    throw Error('请输入绝对路径，不能包含 . 或 ..')
  const clean = path.replace(/\/+/g, '/').replace(/\/$/, '') || '/'
  if (!allowRoot && clean === '/') throw Error('不能操作根目录')
  return clean
}
export function child(path: string, name: string) {
  if (!name || name.includes('/')) throw Error('文件名不能为空或包含 /')
  return remotePath(path + '/' + name)
}
export const quote = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'"

export function directoryCommand(path: string) {
  return (
    'cd ' +
    quote(remotePath(path, true)) +
    ' && [ -r . ] && [ -x . ] || { echo "目录不存在或无权访问"; exit 1; }; ' +
    'find . -mindepth 1 -maxdepth 1 -exec stat -Lc "%f|%s|%Y|%n" {} + 2>/dev/null || echo "!partial"'
  )
}

export function entries(output: string) {
  let partial = false
  const rows: Entry[] = []
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue
    if (line === '!partial') {
      partial = true
      continue
    }
    const m = line.match(/^([\da-f]+)\|(\d+)\|(-?\d+)\|\.\/([^/]+)$/i)
    if (!m) throw Error('无法解析目录，可能包含特殊文件名')
    const type = parseInt(m[1], 16) & 0xf000
    if (type === 0x4000 || type === 0x8000)
      rows.push({ name: m[4], dir: type === 0x4000, bytes: +m[2], modified: +m[3] * 1000 })
  }
  rows.sort(
    (a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
  )
  return { rows, partial }
}

export function inventory(output: string, user: string) {
  const rows: Package[] = []
  let fallback = ''
  for (const line of output.split(/\r?\n/)) {
    if (line === 'END ' + user) return rows
    if (line.startsWith('DEFAULT ')) fallback = line.slice(8)
    if (!line.startsWith('APP ')) continue
    const app: Package = JSON.parse(line.slice(4))
    if (!packageId.test(app.id)) continue
    if (app.icon === '*') app.icon = fallback
    rows.push(app)
  }
  throw Error('应用信息不完整')
}

export function processes(output: string, packages: string, user: string): ProcessRow[] {
  const owners = new Map<string, string>()
  for (const line of packages.split(/\r?\n/)) {
    const match = line.trim().match(/^package:(\S+)\s+uid:(\d+)$/)
    if (match && packageId.test(match[1])) owners.set(match[1], match[2])
  }
  const rows: ProcessRow[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(\S+)\s+(.+)$/)
    if (!m) continue
    const [, pid, uid, owner, rss, time, name] = m
    const id = name.split(':')[0]
    // Android allocates a range of 100000 UIDs per user. ps includes other profiles.
    const sameUser = Math.floor(Number(uid) / 100000) === Number(user)
    rows.push({
      identity: [pid, uid, name].join(':'),
      pid: +pid,
      user: owner,
      rss: +rss * 1024,
      time,
      name,
      pkg: sameUser && owners.get(id) === uid ? id : undefined
    })
  }
  return rows.sort((a, b) => b.rss - a.rss)
}

export const metricsCommand =
  [
    'cat /proc/uptime',
    'cat /proc/meminfo',
    'grep "^cpu" /proc/stat 2>/dev/null',
    'grep -H . /sys/devices/system/cpu/cpu*/cpufreq/scaling_cur_freq 2>/dev/null',
    'dumpsys battery',
    'dumpsys activity activities 2>/dev/null | grep -E "topResumedActivity|mResumedActivity"'
  ].join('; ') + '; true'

export function metrics(data: string): Sample {
  const field = (name: string) => Number(data.match(new RegExp('^\\s*' + name + ':\\s*(\\d+)', 'm'))?.[1])
  const total = field('MemTotal')
  const speeds = new Map(
    Array.from(data.matchAll(/\/(cpu\d+)\/cpufreq\/scaling_cur_freq:(\d+)/g), (m) => [
      m[1],
      Math.round(+m[2] / 1000)
    ])
  )
  const cpu = Array.from(data.matchAll(/^(cpu\d*)\s+([\d ]+)$/gm), (m) => {
    const times = m[2].trim().split(/\s+/).map(Number)
    return {
      id: m[1],
      mhz: speeds.get(m[1]) || undefined,
      total: times.slice(0, 8).reduce((a, b) => a + b, 0),
      idle: times[3] + (times[4] || 0)
    }
  })
  const foreground = data.match(/(?:topResumedActivity|mResumedActivity).*?\s([\w.]+)\//)?.[1] || ''
  return {
    uptime: parseFloat(data),
    total,
    used: total - field('MemAvailable'),
    cpu,
    foreground,
    level: field('level'),
    temperature: field('temperature') / 10,
    voltage: field('voltage') / 1000
  }
}

export const overviewCommand = [
  'getprop',
  'wm size',
  'wm density',
  'settings get system font_scale',
  'uname -r',
  'getconf _NPROCESSORS_ONLN',
  'df -k /data | tail -1',
  'ip -o -4 addr show scope global',
  'cat /proc/meminfo',
  'dumpsys battery',
  'cat /proc/uptime'
].join('; echo "__HITOOLS__"; ')

export function overview(data: string): Record<string, string> {
  const [props, size, density, font, kernel, cores, storage, ip, mem, battery, uptime] = data
    .split('__HITOOLS__')
    .map((s) => s.trim())
  if (!uptime) throw Error('未能读取完整的设备信息')
  const dict = new Map(Array.from(props.matchAll(/^\[(.+?)\]: \[(.*)\]$/gm), (m) => [m[1], m[2]]))
  const prop = (key: string) => dict.get('ro.' + key) || '—'
  const info = metrics([uptime, mem, battery].join('\n'))
  const capacity = storage.split(/\s+/)
  const gb = (n: number) => (Number.isFinite(n) ? (n / 1048576).toFixed(1) + ' GiB' : '—')
  const usage = (used: number, total: number) => gb(used) + ' / ' + gb(total)
  return {
    品牌: prop('product.brand'),
    型号: prop('product.model'),
    设备名: prop('product.device'),
    'Android 版本': prop('build.version.release'),
    'API 级别': prop('build.version.sdk'),
    内核: kernel,
    处理器: dict.get('ro.soc.model') || prop('hardware'),
    'CPU 架构': prop('product.cpu.abi'),
    核心数: cores,
    内存: usage(info.used, info.total),
    存储: usage(+capacity[2], +capacity[1]),
    'IP 地址': Array.from(ip.matchAll(/\binet ([\d.]+)/g), (m) => m[1]).join(', ') || '—',
    物理分辨率: size.match(/(\d+x\d+)/)?.[1] || '—',
    当前分辨率: size.match(/\d+x\d+/g)?.at(-1) || '—',
    屏幕密度: density.match(/\d+/g)?.at(-1) || '—',
    字体缩放: font || '—',
    电量: Number.isFinite(info.level) ? info.level + '%' : '—',
    运行时间: Math.floor(info.uptime / 3600) + ' 小时 ' + Math.floor((info.uptime / 60) % 60) + ' 分钟'
  }
}
