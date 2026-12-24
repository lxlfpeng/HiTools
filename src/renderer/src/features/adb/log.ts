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
  return { ...entry, id, pkg, date, stamp, raw }
}

function two(n: number) {
  return String(n).padStart(2, '0')
}

type Subject = { pkg?: string; user?: string; pid?: string }
export type LogRow = ReturnType<typeof logRow> & { packageUser?: string; reported?: Subject }
export function marker(row: LogRow) {
  // The process name is resolved asynchronously and is not part of the original record.
  return [row.seconds, row.nanos, row.uid ?? '', row.raw].join('\0')
}
export function packageName(row: LogRow) {
  return row.pkg || (row.pid ? 'pid-' + row.pid : '')
}
export function ownersOf(snapshot: import('../../../../shared/adb').AdbResults['processes']) {
  const byPid = new Map(snapshot.rows.map((r) => [String(r.pid), r]))
  return (entry: LogcatEntry): Pick<LogRow, 'pkg' | 'packageUser' | 'reported'> => {
    const pid = entry.tag === 'ActivityManager' ? entry.message.match(/^\s*PID:\s*(\d+)\b/m)?.[1] : undefined
    const subject = pid && byPid.get(pid)
    const report = subject && subject.pkg ? { reported: { pid, pkg: subject.pkg, user: snapshot.user } } : {}
    const p = byPid.get(entry.pid)
    if (p && (!entry.uid || p.uid === entry.uid) && p.pkg)
      return { ...report, pkg: p.pkg, packageUser: snapshot.user }
    const pkg = entry.uid && snapshot.uids?.[entry.uid]
    if (pkg) return { ...report, pkg, packageUser: snapshot.user }
    return p && (!entry.uid || p.uid === entry.uid)
      ? { ...report, pkg: p.name }
      : { ...report, pkg: undefined }
  }
}

export const defaults = {
  pkg: '',
  user: '',
  label: '',
  pid: '',
  tag: '',
  exactTag: false,
  exactPkg: false,
  skipTag: '',
  skipPkg: '',
  level: 'V',
  q: '',
  regex: false,
  follow: false,
  events: false,
  colors: '',
  omitTag: '',
  omitPkg: '',
  omitText: '',
  omitPid: '',
  since: '',
  until: ''
}
export type LogFilter = typeof defaults
export function keywords(input: string) {
  return [
    ...new Set(
      input
        .split(/[,，\n]/)
        .map((k) => k.trim())
        .filter(Boolean)
    )
  ]
}
export const levels = 'VDIWEF'
export function query(f: LogFilter) {
  const omit: Record<string, string[]> = {
    tag: keywords(f.omitTag),
    package: keywords(f.omitPkg),
    message: keywords(f.omitText),
    pid: keywords(f.omitPid)
  }
  const term = f.q
    .replace(
      /(?:^|\s)-(tag|package|message|pid):(?:"([^"]+)"|(\S+))/gi,
      (_, field: string, quoted: string, value: string) => {
        omit[field.toLowerCase()].push(quoted || value)
        return ''
      }
    )
    .trim()
  for (const key in omit) omit[key] = omit[key].map((item) => item.toLowerCase())
  const lower = term.toLowerCase(),
    tag = f.tag.trim().toLowerCase(),
    pkg = f.pkg.trim().toLowerCase(),
    pid = f.pid.trim()
  const excluded = (field: string, text: string) => omit[field].some((s) => text.toLowerCase().includes(s))
  const skipTag = new Set(f.skipTag.split('\n').filter(Boolean))
  const skipPkg = new Set(f.skipPkg.split('\n').filter(Boolean))
  const min = levels.indexOf(f.level)
  const since = f.since ? Date.parse(f.since) : -Infinity
  const until = f.until ? Date.parse(f.until) : Infinity
  const cache = new WeakMap<LogRow, boolean>()
  function accept(r: LogRow, target?: Subject) {
    if (
      ((f.since || f.until) && (!r.stamp || r.date.getTime() < since || r.date.getTime() > until)) ||
      levels.indexOf(r.level) < min ||
      (pid && r.pid !== pid && target?.pid !== pid) ||
      (tag && (f.exactTag ? r.tag !== f.tag : !r.tag.toLowerCase().includes(tag)))
    )
      return false
    const matches = (name: string | undefined, user?: string) =>
      f.user
        ? user === f.user && name === f.pkg
        : f.exactPkg
          ? name === f.pkg
          : name?.toLowerCase().includes(pkg)
    if (pkg && !matches(packageName(r), r.packageUser) && !matches(target?.pkg, target?.user)) return false
    if (
      skipTag.has(r.tag) ||
      skipPkg.has(packageName(r)) ||
      (target?.pkg && (skipPkg.has(target.pkg) || excluded('package', target.pkg))) ||
      (target?.pid && omit.pid.includes(target.pid)) ||
      omit.pid.includes(r.pid) ||
      excluded('package', packageName(r)) ||
      excluded('message', r.message) ||
      excluded('tag', r.tag)
    )
      return false
    return !term || f.regex || r.raw.toLowerCase().includes(lower)
  }
  return {
    term,
    unfiltered:
      !term &&
      !pid &&
      !pkg &&
      !tag &&
      !f.since &&
      !f.until &&
      min === 0 &&
      !skipTag.size &&
      !skipPkg.size &&
      Object.values(omit).every((items) => !items.length),
    accept(r: LogRow, target?: Subject) {
      if (target) return accept(r, target)
      const old = cache.get(r)
      if (old !== undefined) return old
      const matched = accept(r)
      cache.set(r, matched)
      return matched
    }
  }
}
export type Hit = [number, number]
export function regexHits(text: string, pattern: RegExp) {
  const hits: Hit[] = []
  for (const m of text.matchAll(pattern)) {
    hits.push([m.index!, m.index! + m[0].length])
    if (hits.length >= 128) break
  }
  return hits
}

export type Incident = { kind: 'Java' | 'Native' | 'ANR'; rows: LogRow[]; target?: Subject }

function anrSubject(rows: LogRow[]): Subject | undefined {
  const first = rows[0]
  if (first.tag === 'am_anr') {
    const fields = first.message.match(/^\s*(?:am_anr\s*:\s*)?\[\s*(\d+),\s*(\d+),\s*([\w.]+)/)
    if (fields) return { user: fields[1], pid: fields[2], pkg: fields[3] }
  }
  if (first.tag !== 'ActivityManager') return
  const pkg = first.message.match(/^\s*ANR in\s+([\w.]+)/i)?.[1]
  if (!pkg) return
  const verified = rows.find((r) => r.reported)?.reported
  const pid = rows.map((r) => r.message.match(/^\s*PID:\s*(\d+)/m)?.[1]).find(Boolean)
  // Never infer a profile from the system process that printed the ANR.
  return { pkg, pid, user: verified?.pkg === pkg && verified.pid === pid ? verified.user : undefined }
}

function resolveIncidents(groups: Incident[]) {
  const signals = new Map<string, Incident>()
  const merged = new Set<Incident>()
  for (const e of groups) {
    if (e.kind === 'ANR') e.target = anrSubject(e.rows)
    if (e.kind !== 'Native') continue
    const head = e.rows[0]
    if (/^\s*Fatal signal /i.test(head.message)) {
      signals.set(head.pid, e)
      continue
    }
    // A tombstone comes from a different emitter. Its pid line identifies the crashing process.
    const dump = e.rows.map((r) => r.message).join('\n')
    const pid = dump.match(/^\s*pid:\s*(\d+)\b/im)?.[1]
    if (!pid) continue
    const signal = signals.get(pid)
    if (!signal) continue
    const source = signal.rows[0]
    const delta = head.date.getTime() - source.date.getTime()
    const code = dump.match(/^\s*signal (\d+)\b/im)?.[1]
    if (delta < 0 || delta > 10000 || (code && code !== source.message.match(/Fatal signal (\d+)/i)?.[1]))
      continue
    signal.rows.push(...e.rows)
    signal.target = { pid, pkg: source.pkg, user: source.packageUser }
    signals.delete(pid)
    merged.add(e)
  }
  return groups.filter((e) => !merged.has(e))
}

function continuation(kind: Incident['kind'], text: string) {
  if (kind === 'Java')
    return /^(?:Process:|at\s|Caused by:|Suppressed:|\.{3} |\S+(?:Exception|Error|Throwable)\b|(?:[\w$]+\.)+[A-Za-z_$][\w$]*(?::|$)|[A-Z][\w$]*: )/.test(
      text
    )
  if (kind === 'ANR')
    return /^(?:PID:|Reason:|Parent:|ErrorId:|Frozen:|Load:|CPU usage|[0-9.]+%|Pressure:)/i.test(text)
  return /^(?:Build fingerprint:|Revision:|ABI:|Timestamp:|Cmdline:|pid:|signal |Abort message:|backtrace:|#\d+|(?:[xrwdv]\d+|[er](?:[abcd]x|[sb]p|[sd]i|ip|flags)|lr|fp|pc|sp|ip|ps|pstate|cpsr|pst|fault addr)\s+|Cause:|Process uptime:|tagged_addr_ctrl:|pac_enabled_keys:|\d+ total frames|uid:|esr\s)/i.test(
    text
  )
}

export function incidents(rows: LogRow[]) {
  const result: Incident[] = []
  const open = new Map<string, Incident>()
  for (const r of rows) {
    const text = r.message.trimStart()
    const kind =
      /^FATAL EXCEPTION(?:\s*:|$)/i.test(text) && /^AndroidRuntime$/i.test(r.tag)
        ? 'Java'
        : /^(?:Fatal signal \d+|\*{3} \*{3} \*{3}|signal \d+ \(SIG)/i.test(text)
          ? 'Native'
          : /^(?:ANR in |Application Not Responding\b|am_anr\s*:)/i.test(text) || r.tag === 'am_anr'
            ? 'ANR'
            : undefined
    if (!kind && !open.size) continue
    const key = [r.uid, r.pid, r.tid, r.tag].join(':')
    const prev = open.get(key)
    if (!prev && !kind) continue
    const last = prev?.rows.at(-1)
    const delta = last ? r.date.getTime() - last.date.getTime() : Infinity
    if (prev && delta >= 0 && delta <= 3000 && prev.rows.length < 256 && continuation(prev.kind, text))
      prev.rows.push(r)
    else if (kind) {
      const event: Incident = { kind, rows: [r] }
      result.push(event)
      open.set(key, event)
    } else open.delete(key)
  }
  return resolveIncidents(result)
}

// HiTools exports and adb logcat -v threadtime may have continuation lines.
// Preserve the original text for copy/export, including whitespace and precision.
export function parseLogs(text: string) {
  if (text.includes('\0')) throw new Error('请导入 UTF-8 文本日志')
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r?\n$/, '')
    .split(/\r?\n/, 100001)
  if (lines.length > 100000) throw new Error('日志超过 10 万行，请分段导入')
  if (!text.trim()) throw new Error('日志文件没有内容')
  const pattern =
    /^(?:(\d{4})-)?(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{1,9})\s+(\d+)\s+(\d+)\s+([VDIWEFA])\s+([^:]+): ?(.*)$/
  const rows: LogRow[] = []
  let year = new Date().getFullYear()
  for (const line of lines) {
    if (line.length > 131072) throw new Error('单条日志超过 128K 字符，请分段导入')
    const m = line.match(pattern)
    const prev = rows.at(-1)
    if (m) {
      const [, y, month, day, h, min, sec, frac, pid, tid, level, tag, message] = m
      if (y) year = Number(y)
      else if (month === '01' && prev?.stamp.startsWith('12-')) year++
      const seconds =
        new Date(year, Number(month) - 1, Number(day), Number(h), Number(min), Number(sec)).getTime() / 1000
      const nanos = Number(frac.padEnd(9, '0'))
      const row = logRow(
        { seconds, nanos, pid, tid, level: level === 'A' ? 'F' : level, tag: tag.trim(), message },
        rows.length
      )
      rows.push({ ...row, raw: line })
    } else if (prev?.stamp && !/^--------- beginning of /.test(line)) {
      if (prev.message.length + line.length > 131072) throw new Error('单条日志超过 128K 字符，请分段导入')
      prev.message += '\n' + line
      prev.raw += '\n' + line
    } else {
      const row = logRow(
        { seconds: 0, nanos: 0, pid: '', tid: '', level: 'I', tag: '', message: line },
        rows.length
      )
      rows.push({ ...row, stamp: '', raw: line })
    }
  }
  return rows
}
