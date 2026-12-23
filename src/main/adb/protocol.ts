import type { Device, Entry, Package, ProcessRow, Sample } from '../../shared/adb'

export const packageId = /^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*$/

// Windows treats a device name before the first dot as reserved even with
// additional extensions. Keep exported names portable between hosts.
const reservedDevice = /^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³]) *\./i
export function apkFileName(pkg: string, info?: Pick<Package, 'label' | 'version'>, split = false) {
  const version = info?.version?.replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 64)
  const extension = split ? '.apks' : '.apk'
  // Package IDs and sanitized versions are ASCII. Avoid truncating a package
  // ID into a different ID when the suggested filename is too long.
  const escape = reservedDevice.test(pkg + extension) ? '_' : ''
  const budget = 255 - escape.length
  if (pkg.length + extension.length > budget) throw Error('应用包名过长，无法生成导出文件名')
  const includeVersion = version && pkg.length + version.length + 1 + extension.length <= budget
  const suffix = pkg + (includeVersion ? '-' + version : '') + extension
  const label = info?.label
    ?.replace(/[\\/:*?"<>|\p{Cc}\p{Bidi_Control}]+/gu, '_')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '')
  if (!label || label === pkg) return escape + suffix

  // Keep the package and version intact when shortening a long Unicode label.
  let remaining = 255 - Buffer.byteLength(suffix) - 1
  let prefix = ''
  const portable = reservedDevice.test(label) ? '_' + label : label
  for (const char of portable) {
    remaining -= Buffer.byteLength(char)
    if (remaining < 0) break
    prefix += char
  }
  return prefix ? prefix.trimEnd() + '-' + suffix : escape + suffix
}

export function devices(output: string): Device[] {
  const rows: Device[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(
      /^(\S+)\s+(device|unauthorized|offline|no permissions|recovery|sideload|bootloader|authorizing)\b/
    )
    if (!m) continue
    const transportId = line.match(/(?:^|\s)transport_id:([1-9]\d*)(?=\s|$)/)?.[1]
    rows.push({
      ...(transportId && { transportId }),
      serial: m[1],
      state: m[2],
      model: line.match(/\bmodel:(\S+)/)?.[1].replaceAll('_', ' ') || m[1]
    })
  }
  return rows
}

// Other displays (including virtual 1x1 displays) can precede the built-in display.
export function displayGeometry(dump: string) {
  const display = dump.split(/(?=^\s*Display: mDisplayId=)/m).find((block) => /mDisplayId=0\b/.test(block))
  if (!display) return
  const size = display.match(/\bcur=(\d+)x(\d+)/)
  const rotation = display.match(/\bmRotation=(?:ROTATION_(0|90|180|270)|([0-3]))\b/)
  return {
    width: size ? +size[1] : undefined,
    height: size ? +size[2] : undefined,
    rotation: rotation ? (rotation[1] ? +rotation[1] / 90 : +rotation[2]) : undefined
  }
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

// Use lstat metadata even when a link's target is displayed as a directory.
export const fileVersionFormat = '%f|%s|%Y|%d:%i:%y:%z'

export function directoryCommand(path: string, resolveLinks = true) {
  return (
    'cd ' +
    quote(remotePath(path, true)) +
    ' && [ -r . ] && [ -x . ] || { echo "目录不存在或无权访问"; exit 1; }; ' +
    `find . -mindepth 1 -maxdepth 1 -exec stat -c "${fileVersionFormat}|%n" {} + 2>/dev/null || echo "!partial"` +
    (resolveLinks
      ? `; find . -mindepth 1 -maxdepth 1 -type l -exec stat -Lc "target|${fileVersionFormat}|%n" {} + 2>/dev/null || true`
      : '')
  )
}

export function entries(output: string, includeLinks = true) {
  let partial = false
  const rows: Entry[] = []
  const links = new Map<string, Entry>()
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue
    if (line === '!partial') {
      partial = true
      continue
    }
    const target = line.startsWith('target|')
    const m = (target ? line.slice(7) : line).match(
      /^([\da-f]+)\|(\d+)\|(-?\d+)\|(?:(\d+:\d+:[^|]+)\|)?\.\/([^/]+)$/i
    )
    if (!m) throw Error('无法解析目录，可能包含特殊文件名')
    const mode = parseInt(m[1], 16)
    const type = mode & 0xf000
    const row: Entry = { mode, name: m[5], dir: type === 0x4000, bytes: +m[2], modified: +m[3] * 1000 }
    if (m[4]) row.version = m.slice(1, 5).join('|')
    if (target) {
      // Keep the link's own mode for display. Never follow links during recursive downloads.
      const link = links.get(row.name)
      if (link && (row.dir || type === 0x8000)) {
        link.dir = row.dir
        link.bytes = row.bytes
        // Reads follow the target. Rename and delete still act on the link itself.
        if (link.version && row.version) link.sourceVersion = link.version + '\n' + row.version
      }
    } else if (type === 0x4000 || type === 0x8000 || (includeLinks && type === 0xa000)) {
      if (type === 0xa000) links.set(row.name, row)
      rows.push(row)
    }
  }
  rows.sort((a, b) => Number(b.dir) - Number(a.dir))
  return { rows, partial }
}

// dumpsys diskstats contains parallel arrays for the owner. Never guess an
// alignment on a partial snapshot or count the cache twice as part of data.
export function packageStorage(output: string) {
  const result = new Map<string, Pick<Package, 'appSize' | 'dataSize' | 'cacheSize'>>()
  const arrays = new Map<string, unknown[]>()
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s*(Package Names|App Sizes|App Data Sizes|Cache Sizes):\s*(.*)$/)
    if (!match) continue
    try {
      const values = JSON.parse(match[2])
      if (!Array.isArray(values) || arrays.has(match[1])) return result
      arrays.set(match[1], values)
    } catch {
      return result
    }
  }
  const ids = arrays.get('Package Names')
  const apps = arrays.get('App Sizes')
  const data = arrays.get('App Data Sizes')
  const cache = arrays.get('Cache Sizes')
  if (!ids || apps?.length !== ids.length || data?.length !== ids.length || cache?.length !== ids.length)
    return result
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
  for (const [i, id] of ids.entries()) {
    const appSize = apps[i],
      dataBytes = data[i],
      cacheSize = cache[i]
    if (
      typeof id === 'string' &&
      packageId.test(id) &&
      valid(appSize) &&
      valid(dataBytes) &&
      valid(cacheSize)
    ) {
      result.set(id, { appSize, dataSize: Math.max(0, dataBytes - cacheSize), cacheSize })
    }
  }
  return result
}

// ColorOS reports a frozen package as disabled. Only the per-user Oplus
// freeze state distinguishes it from a regular disabled application.
export type FreezeLookup = (id: string) => boolean | null

export function freezeHeader(line: string, user: string): FreezeLookup | undefined {
  const prefix = 'FREEZE ' + user + ' '
  if (!line.startsWith(prefix)) return
  try {
    const names: unknown = JSON.parse(line.slice(prefix.length))
    if (!Array.isArray(names) || !names.every((id) => typeof id === 'string' && packageId.test(id))) return
    const ids = new Set(names)
    return (id) => ids.has(id)
  } catch {
    return
  }
}

export function frozenPackages(dump: string, user: string): FreezeLookup {
  if (dump.trim() === 'STANDARD') return () => false
  const states = new Map<string, boolean | null>()
  let id: string | undefined
  for (const line of dump.split(/\r?\n/)) {
    const header = line.match(/^\s*Package \[([^\]]+)\]/)
    if (header) {
      id = header[1]
      continue
    }
    if (!id || states.has(id) || !line.trimStart().startsWith('User ' + user + ':')) continue
    // Only verified rows can mark a disabled app as safe for ordinary enable.
    const ofs = line.match(/\bofs=(\d+)\b/)?.[1]
    const enabled = line.match(/\benabled=(\d+)\b/)?.[1]
    let state: boolean | null = null
    if (/\binstalled=true\b/.test(line)) {
      if (enabled === '2' && ofs === '2') state = true
      if (enabled && ['0', '2', '3', '4'].includes(enabled) && ofs === '0') state = false
    }
    states.set(id, state)
  }
  return (id) => states.get(id) ?? null
}

export function packageReader(
  user: string,
  cached: ReadonlyMap<string, Package>,
  batch?: (rows: Package[]) => void,
  frozen: FreezeLookup = () => false
) {
  const rows: Package[] = []
  let fallback = ''
  let complete = false
  function accept(line: string) {
    if (complete) return
    if (line === 'END ' + user) {
      complete = true
      return
    }
    if (line.startsWith('DEFAULT ')) fallback = line.slice(8)
    const hit = line.startsWith('HIT ')
    if (!hit && !line.startsWith('APP ')) return
    let app: Package = JSON.parse(line.slice(4))
    if (!packageId.test(app.id)) return
    if (hit) {
      const prev = cached.get(app.id)
      if (!prev || !prev.key || prev.key !== app.key) throw Error('应用信息缓存已失效')
      // Storage stats are live and may be unavailable on a later scan.
      app = { ...prev, appSize: app.appSize, dataSize: app.dataSize, cacheSize: app.cacheSize }
    }
    if (app.icon === '*') {
      app.icon = fallback
      app.defaultIcon = true
    }
    app.frozen = app.enabled ? false : frozen(app.id)
    rows.push(app)
    if (rows.length % 50 === 0) batch?.(rows.slice(-50))
  }
  function finish() {
    if (!complete) throw Error('应用信息不完整')
    return rows
  }
  return { accept, finish }
}

export function inventory(output: string, user: string) {
  const reader = packageReader(user, new Map())
  output.split(/\r?\n/).forEach(reader.accept)
  return reader.finish()
}

// Keep numeric UID alongside AYA's display fields so a name alone never authorizes force-stop.
export const topCommand = 'top -b -n 1 -o PID,%CPU,TIME+,RES,UID,USER,NAME,ARGS'

function residentBytes(value: string) {
  const match = value.match(/^(\d+(?:\.\d+)?)([KMGT]?)B?$/i)
  if (!match) return
  return Math.round(Number(match[1]) * 1024 ** ' KMGT'.indexOf(match[2].toUpperCase()))
}

export function processes(output: string, packages: string, user: string, top = false): ProcessRow[] {
  const owners = new Map<string, string>()
  for (const line of packages.split(/\r?\n/)) {
    const match = line.trim().match(/^package:(\S+)\s+uid:(\d+)$/)
    if (match && packageId.test(match[1])) owners.set(match[1], match[2])
  }
  const rows: ProcessRow[] = []
  const lines = output.split(/\r?\n/)
  // Older Android top uses CPU%, RSS and a textual UID. It can lack TIME+ entirely.
  const columns = top
    ? lines
        .find((line) => /^\s*PID\s/i.test(line))
        ?.trim()
        .toUpperCase()
        .split(/\s+/)
    : ['PID', 'UID', 'USER', 'RSS', 'TIME', 'NAME']
  if (!columns) return rows
  const index = (...names: string[]) => columns.findIndex((name) => names.includes(name))
  const uidIndex = index('UID')
  const userIndex = index('USER')
  const nameIndex = index('NAME', 'CMD', 'COMMAND')
  const rssIndex = index('RES', 'RSS')
  const timeIndex = index('TIME+', 'TIME')
  const cpuIndex = index('%CPU', 'CPU%')
  const argsIndex = index('ARGS', '[ARGS]')
  for (const line of lines) {
    const parts = line.trim().split(/\s+/)
    const pid = parts[0]
    const uid = parts[uidIndex] || ''
    const owner = parts[userIndex] || uid
    const name = top ? parts[nameIndex] : parts.slice(nameIndex).join(' ')
    if (!/^\d+$/.test(pid) || !name || !owner || (!top && !/^\d+$/.test(uid))) continue
    if (top && argsIndex >= 0 && parts.slice(argsIndex).join(' ') === topCommand) continue
    const res = parts[rssIndex] || ''
    const rss = top ? residentBytes(res) : Number(res) * 1024
    if (rss == null || !Number.isFinite(rss) || rss < 0) continue
    const cpu = Number(parts[cpuIndex]?.replace(/%$/, ''))
    const id = name.split(':')[0]
    // Android allocates a range of 100000 UIDs per user. Both snapshots include other profiles.
    const sameUser = Math.floor(Number(uid) / 100000) === Number(user)
    rows.push({
      identity: [pid, uid, name].join(':'),
      uid: /^\d+$/.test(uid) ? uid : undefined,
      pid: +pid,
      user: owner,
      rss,
      res: top ? res : undefined,
      cpu: Number.isFinite(cpu) ? cpu : undefined,
      time: parts[timeIndex] || '—',
      name,
      pkg: sameUser && owners.get(id) === uid ? id : undefined
    })
  }
  return rows.sort((a, b) => b.rss - a.rss)
}

const cpuCounters = 'grep "^cpu" /proc/stat 2>/dev/null'
export function metricsFor(cpu = true, memory = true, battery = true, frames = true, warmup = true) {
  return (
    [
      'cat /proc/uptime',
      memory && 'cat /proc/meminfo',
      ...(cpu
        ? [
            cpuCounters,
            'grep -H . /sys/devices/system/cpu/cpu*/cpufreq/scaling_cur_freq 2>/dev/null',
            ...(warmup ? ['sleep 0.05', 'echo __CPU_END__', cpuCounters] : [])
          ]
        : []),
      battery && 'dumpsys battery',
      'echo __USER__$(am get-current-user 2>/dev/null)',
      battery && 'dumpsys thermalservice 2>/dev/null | grep "Temperature{"',
      frames &&
        'dumpsys activity activities 2>/dev/null | grep "ResumedActivity" || dumpsys activity processes 2>/dev/null | grep -m1 "top-activity"'
    ]
      .filter(Boolean)
      .join('; ') + '; true'
  )
}
export const metricsCommand = metricsFor()

function counters(data: string) {
  const rows = new Map<string, { total: number; idle: number }>()
  for (const match of data.matchAll(/^(cpu\d*)[ \t]+([\d \t]+)\r?$/gm)) {
    const times = match[2].trim().split(/\s+/).map(Number)
    if (times.length < 4) continue
    // AYA counts iowait, IRQ and softirq as load, excluding steal and guest ticks.
    rows.set(match[1], { total: times.slice(0, 7).reduce((a, b) => a + b, 0), idle: times[3] })
  }
  return rows
}

export function metrics(data: string): Sample {
  const field = (name: string) =>
    Number(data.match(new RegExp('^\\s*' + name + ':\\s*(-?\\d+(?:\\.\\d+)?)', 'm'))?.[1])
  const total = field('MemTotal')
  const free = field('MemAvailable')
  const available = Number.isFinite(free) ? free : field('MemFree')
  const level = field('level')
  const scale = field('scale')
  const capacity = Number.isFinite(scale) ? scale : 100
  const rawVoltage = field('voltage')
  const voltage = rawVoltage / (rawVoltage >= 100000 ? 1e6 : rawVoltage >= 100 ? 1000 : 1)
  const rawTemp = field('temperature')
  const decimalTemp = /^\s*temperature:\s*-?\d+\.\d+/m.test(data)
  // dumpsys normally reports tenths of a degree. Some vendors return decimal °C or milli-°C.
  const temperature =
    rawTemp / (Math.abs(rawTemp) >= 1000 ? 1000 : decimalTemp && Math.abs(rawTemp) <= 90 ? 1 : 10)
  const speeds = new Map(
    Array.from(data.matchAll(/\/(cpu\d+)\/cpufreq\/scaling_cur_freq:(\d+)/g), (m) => [
      m[1],
      Math.floor(+m[2] / 1000)
    ])
  )
  const [start, end] = data.split('__CPU_END__')
  const before = counters(start)
  const after = end ? counters(end) : before
  const cpu = Array.from(after, ([id, current]) => {
    const last = end ? before.get(id) : undefined
    const ticks = current.total - (last?.total ?? 0)
    const busy = last && ticks > 0 ? ticks - (current.idle - last.idle) : undefined
    const load = busy != null && busy >= 0 && busy <= ticks ? busy / ticks : undefined
    return { id, ...current, load, mhz: speeds.get(id) || undefined }
  })
  const temperatures = new Map<string, number>()
  for (const match of data.matchAll(/Temperature\{([^}\r\n]+)}/g)) {
    const fields = match[1]
    const name = fields.match(/mName\s*=\s*([^,}]+)/)?.[1].trim()
    if (!name || !(/^cpu/i.test(name) || /mType\s*=\s*(?:0|CPU)\b/i.test(fields))) continue
    const raw = Number(fields.match(/mValue\s*=\s*(-?[\d.]+)/)?.[1])
    const value = Math.abs(raw) >= 1000 ? raw / 1000 : raw
    if (value >= -50 && value <= 160) temperatures.set(name, value)
  }
  const sum = [...temperatures.values()].reduce((a, b) => a + b, 0)
  const user = data.match(/^__USER__(\d+)$/m)?.[1]
  const profile =
    data.match(/topResumedActivity.*?\su(\d+)\s/)?.[1] ??
    data.match(/(?:mResumedActivity|\bResumedActivity).*?\su(\d+)\s/)?.[1]
  const foreground =
    data.match(/topResumedActivity.*?\s([\w.]+)\//)?.[1] ||
    data.match(/(?:mResumedActivity|\bResumedActivity).*?\s([\w.]+)\//)?.[1] ||
    data.match(/top-activity.*?\d+:([\w.]+)[/:]/)?.[1] ||
    ''
  return {
    uptime: parseFloat(data),
    total,
    used: total > 0 && available >= 0 && available <= total ? total - available : NaN,
    cpu,
    cpuTemperature: temperatures.size ? Number((sum / temperatures.size).toPrecision(3)) : undefined,
    foreground: user && profile && user !== profile ? '' : foreground,
    user,
    level: capacity > 0 && level >= 0 && level <= capacity ? Math.round((100 * level) / capacity) : NaN,
    temperature: temperature >= -50 && temperature <= 90 ? temperature : NaN,
    voltage: voltage > 0 && voltage <= 20 ? voltage : NaN
  }
}

// Reject malformed rows instead of silently omitting an installed split.
export function apkPaths(output: string) {
  const seen = new Set<string>()
  const paths = output
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      if (!line.startsWith('package:/') || !line.endsWith('.apk'))
        throw Error('安装包路径无效，请刷新应用列表')
      const path = remotePath(line.slice(8))
      const name = path.slice(path.lastIndexOf('/') + 1)
      if (/[\\:\p{Cc}]/u.test(name) || name === '.apk' || seen.has(name.toLowerCase()))
        throw Error('安装包文件名无效或重复')
      seen.add(name.toLowerCase())
      return path
    })
  if (!paths.length) throw Error('未找到 APK，请刷新应用列表')
  const base = paths.findIndex((p) => p.endsWith('/base.apk'))
  if (base > 0) paths.unshift(...paths.splice(base, 1))
  return paths
}
