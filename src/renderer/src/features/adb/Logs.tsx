import { useContext, useEffect, useLayoutEffect, useRef, useState, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownToLine,
  Copy,
  Download,
  Pause,
  Play,
  RotateCw,
  Trash2,
  WrapText,
  Ellipsis
} from 'lucide-react'
import LunaLogcat from 'luna-logcat/react'
import type Logcat from 'luna-logcat'
import dateFormat from 'licia/dateFormat'
import 'luna-logcat/css'
import 'luna-virtual-list/css'
import { Target, bridge, Filter, matches, useAdbTheme, useDevice } from './common'
import { logRow, resumeTime } from './log'
import type { LogcatEntry } from '../../../../shared/adb'
import { Menu, at, type Popup } from '../../components/widgets'

// Luna drops 10% of maxNum in one pass. Keep the same window in the raw
// buffer so an unfiltered stream never has to repaint thousands of old rows.
const maxNum = 9091
const trim = Math.round(maxNum / 10)
const limit = maxNum + trim
type LogRow = ReturnType<typeof logRow> & { packageUser?: string }
function packageName(row: LogRow) {
  return row.pkg || (row.pid ? 'pid-' + row.pid : '')
}
const levels = 'VDIWEF'
export function Logs() {
  const s = useDevice()
  const [filter, change] = useState('')
  const [tag, setTag] = useState('')
  const [level, setLevel] = useState('V')
  const [wrap, setWrap] = useState(() => localStorage.getItem('adb.log.wrap') !== 'false')
  const [streamError, setStreamError] = useState('')
  const [compact, setCompact] = useState(false)
  const [paused, pause] = useState(false)
  const nextId = useRef(0)
  const cursor = useRef<string | undefined>(undefined)
  const tail = useRef<string[]>([])
  const [gap, setGap] = useState(false)
  const [ended, end] = useState(false)
  const [rows, setRows] = useState<LogRow[]>([])
  const [pkg, setPkg] = useState('')
  const [packageUser, setPackageUser] = useState<string>()
  const { link } = useContext(Target)
  const [pid, setPid] = useState('')
  useLayoutEffect(() => {
    if (!link) return
    setPid(link.row ? String(link.row.pid) : '')
    setPkg(link.pkg || '')
    setPackageUser(link.pkg ? link.user : undefined)
    setTag('')
    change('')
    setLevel('V')
    pause(false)
  }, [link])
  const theme = useAdbTheme()
  const log = useRef<Logcat | null>(null)
  const [popup, menu] = useState<Popup>()
  const flushPending = useRef<() => void>(() => {})
  const displayed = useRef<LogRow[]>([])
  useEffect(() => {
    if (!s.active) menu(undefined)
    if (!s.active || paused) return
    // Keep the package seen at capture time. Never relabel older rows after PID reuse.
    let owners: Map<string, Pick<LogRow, 'pkg' | 'packageUser'>> | undefined
    const firstId = nextId.current
    let endId: number | undefined
    let refreshTimer: number
    const loadOwners = async () => {
      const processes = await bridge.run(s.serial, 'processes').catch(() => undefined)
      if (endId !== undefined && owners) return
      const snapshot = new Map<string, Pick<LogRow, 'pkg' | 'packageUser'>>()
      for (const row of processes?.rows ?? [])
        snapshot.set(String(row.pid), {
          pkg: row.pkg || row.name,
          packageUser: row.pkg ? processes?.user : undefined
        })
      const until = endId ?? nextId.current
      if (!owners && until > firstId && snapshot.size) {
        // A pending first snapshot can finish after pause. Never label a later stream's PIDs.
        setRows((old) =>
          old.map((row) =>
            row.id >= firstId && row.id < until && snapshot.has(row.pid)
              ? { ...row, ...snapshot.get(row.pid) }
              : row
          )
        )
      }
      if (endId !== undefined) return
      owners = snapshot
      refreshTimer = window.setTimeout(loadOwners, 10000)
    }
    void loadOwners()
    const id = crypto.randomUUID()
    let buffer: LogcatEntry[] = []
    // Resume at the last Android timestamp, including it to avoid skipping ties.
    const since = cursor.current
    const from = since && resumeTime(since)
    const replay = new Map<string, number>()
    for (const raw of tail.current) replay.set(raw, (replay.get(raw) ?? 0) + 1)
    let resuming = !!since
    end(false)
    setStreamError('')
    const flush = () => {
      if (!buffer.length) return
      const batch: LogRow[] = []

      for (const entry of buffer) {
        const owner = owners?.get(entry.pid)
        const row: LogRow = logRow(entry, nextId.current++, owner?.pkg)
        row.packageUser = owner?.packageUser
        const stamp = entry.seconds + '.' + String(entry.nanos).padStart(9, '0')
        if (resuming && stamp === from && stamp !== since) continue
        const key = row.raw
        if (resuming && stamp !== since) {
          // Android may have evicted the checkpoint while the view was paused.
          if (replay.size) setGap(true)
          resuming = false
        }
        if (resuming) {
          const count = replay.get(key) ?? 0
          if (count) {
            if (count === 1) replay.delete(key)
            else replay.set(key, count - 1)
            continue
          }
        }
        if (cursor.current !== stamp) tail.current = []
        cursor.current = stamp
        tail.current.push(key)
        if (tail.current.length > limit) tail.current.shift()
        batch.push(row)
      }
      buffer = []
      if (!batch.length) return
      setRows((old) => {
        const next = old.concat(batch)
        // Trim in batches to avoid rebuilding the entire visible log on every new line.
        if (next.length < limit) return next
        return next.slice(Math.floor((next.length - maxNum) / trim) * trim)
      })
    }
    // Clear must checkpoint records already received, even before the next 200ms flush.
    flushPending.current = flush
    const off = bridge.subscribe((data) => {
      if (data.id !== id) return
      if (data.entries) {
        buffer.push(...data.entries)
        if (buffer.length > limit) {
          buffer = buffer.slice(-limit)
          setGap(true)
        }
      }
      if (data.text.trim()) setStreamError(data.text.trim().slice(0, 240))
      if (data.ended) {
        flush()
        end(true)
      }
    })
    bridge.start(s.serial, 'logcat', id, from)
    const timer = setInterval(flush, 200)
    return () => {
      clearTimeout(refreshTimer)
      clearInterval(timer)
      flush()
      endId = nextId.current
      flushPending.current = () => {}
      off()
      bridge.stop(id)
    }
  }, [s.active, s.serial, s.revision, paused])
  const exactPid = pid.trim()
  const visible = useMemo(
    () =>
      rows.filter(
        (r) =>
          levels.indexOf(r.level) >= levels.indexOf(level) &&
          (!exactPid || r.pid === exactPid) &&
          matches(r.raw, filter) &&
          matches(r.tag, tag) &&
          (packageUser !== undefined
            ? r.pkg === pkg && r.packageUser === packageUser
            : matches(packageName(r), pkg))
      ),
    [rows, level, filter, tag, pkg, exactPid, packageUser]
  )
  useEffect(() => {
    const view = log.current
    if (!view || !s.active) return
    const prev = displayed.current
    const offset = prev.length && visible.length ? prev.indexOf(visible[0]) : 0
    let start = prev.length - offset
    const canAppend =
      offset >= 0 &&
      start <= visible.length &&
      (offset === 0 || (offset % trim === 0 && visible.length >= maxNum)) &&
      visible.slice(0, start).every((row, i) => row === prev[i + offset])
    if (!canAppend) {
      // Luna keeps a second list of displayed entries. Rebuild both on filter or PID changes.
      view.clear()
      view.setOption('filter', {})
      start = 0
    }
    for (let i = start; i < visible.length; i++) {
      const row = visible[i]
      view.append({
        date: row.date,
        pid: Number(row.pid),
        tid: Number(row.tid),
        package: packageName(row),
        tag: row.tag,
        priority: Math.min(6, levels.indexOf(row.level) + 2),
        message: row.level === 'F' ? '[FATAL] ' + row.message : row.message
      })
    }
    displayed.current = visible
  }, [visible, s.active])
  function clear() {
    flushPending.current()
    setGap(false)
    setRows([])
  }
  const text = (items: LogRow[]) => items.map((r) => r.raw).join('\n')
  const save = (items: LogRow[]) =>
    s.perform(() =>
      window.desktop.saveText(text(items), 'logcat-' + dateFormat(new Date(), 'yyyymmddHHMMss') + '.txt')
    )
  const copy = (value: string) => s.perform(() => window.desktop.copyText(value))
  return (
    <div
      className="device-panel device-logs"
      data-compact={compact}
      onMouseOver={(e) => {
        const target = e.target
        if (
          target instanceof HTMLElement &&
          target.matches('.luna-logcat-tag, .luna-logcat-package') &&
          target.scrollWidth > target.clientWidth
        ) {
          target.title = target.textContent || ''
        }
      }}
    >
      <div className="device-toolbar">
        <select
          value={compact ? 'compact' : 'standard'}
          aria-label="日志视图"
          onChange={(e) => setCompact(e.target.value === 'compact')}
        >
          <option value="standard">标准视图</option>
          <option value="compact">紧凑视图</option>
        </select>
        <i />
        <select aria-label="最低日志级别" value={level} onChange={(e) => setLevel(e.target.value)}>
          {['VERBOSE', 'DEBUG', 'INFO', 'WARNING', 'ERROR', 'FATAL'].map((l) => (
            <option key={l} value={l[0]}>
              {l}
            </option>
          ))}
        </select>
        <Filter
          value={pkg}
          set={(q) => {
            setPackageUser(undefined)
            setPkg(q)
          }}
          placeholder="包名"
        />
        <Filter value={pid} set={setPid} placeholder="PID" />
        <Filter value={tag} set={setTag} placeholder="标签" />
        <Filter value={filter} set={change} />
        <span className="spacer" />
        <button title="保存" disabled={!rows.length || s.busy} onClick={() => save(rows)}>
          <Download />
        </button>
        <button title="复制筛选结果" disabled={!visible.length} onClick={() => copy(text(visible))}>
          <Copy />
        </button>
        <i />
        <button
          title="自动换行"
          aria-pressed={wrap}
          onClick={() => {
            localStorage.setItem('adb.log.wrap', String(!wrap))
            setWrap(!wrap)
          }}
        >
          <WrapText />
        </button>
        <button title="滚动到底部" onClick={() => log.current?.scrollToEnd()}>
          <ArrowDownToLine />
        </button>
        <button
          title="重新启动"
          onClick={() => {
            clear()
            cursor.current = undefined
            tail.current = []
            pause(false)
            s.refresh()
          }}
        >
          <RotateCw />
        </button>
        <button title={paused ? '继续' : '暂停'} onClick={() => pause(!paused)}>
          {paused ? <Play /> : <Pause />}
        </button>
        <i />
        <button title="清屏" onClick={clear}>
          <Trash2 />
        </button>
        <button
          title="更多日志操作"
          onClick={(e) =>
            menu(
              at(
                e.currentTarget,
                [
                  { title: '保存筛选结果', disabled: !visible.length, run: () => save(visible) },
                  {
                    title: '重连',
                    run: () => {
                      pause(false)
                      s.refresh()
                    }
                  },
                  {
                    title: '清空设备日志',
                    disabled: s.busy,
                    run: async () => {
                      if (await s.run('clearLogs')) {
                        clear()
                        cursor.current = undefined
                        tail.current = []
                        s.refresh()
                      }
                    }
                  }
                ],
                'right'
              )
            )
          }
        >
          <Ellipsis />
        </button>
      </div>
      <LunaLogcat
        // A filtered window can also shrink when old matches roll out without a filter edit.
        // Keep Luna's fast append path for unfiltered streams and unchanged leading matches.
        key={JSON.stringify([
          filter,
          tag,
          level,
          pkg,
          packageUser,
          exactPid,
          exactPid || filter || tag || pkg || level !== 'V' ? visible[0]?.id : null
        ])}
        className="adb-log"
        theme={theme}
        maxNum={maxNum}
        wrapLongLines={wrap}
        view={compact ? 'compact' : 'standard'}
        onCreate={(v) => {
          log.current = v
          displayed.current = []
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          // Luna's data-idx can refer to a different record after a buffer rollover.
          const entry = e.target instanceof Element ? e.target.closest('.luna-logcat-entry') : null
          const value =
            log.current?.getSelection() || entry?.querySelector('.luna-logcat-message')?.textContent || ''
          menu({
            x: e.clientX,
            y: e.clientY,
            items: [
              { title: '复制', disabled: !value, run: () => copy(value) },
              null,
              { title: '清屏', run: clear }
            ]
          })
        }}
      />
      <div role="status" className="log-status">
        <span>{s.error || streamError || (ended ? '日志流已断开' : paused ? '已暂停' : '实时日志')}</span>
        <span>
          {gap && '部分日志可能缺失 · '}
          {visible.length} / {rows.length} 条
        </span>
      </div>
      {popup &&
        createPortal(<Menu popup={popup} close={() => menu(undefined)} />, document.querySelector('.shell')!)}
    </div>
  )
}
