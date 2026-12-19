import { useContext, useEffect, useRef, useState, useMemo } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { bridge, Filter, matches, Status, Target, useDevice } from './common'
import { useApp } from '../../store'
import { parseLine } from './log'

export function Shell() {
  const { serial } = useContext(Target)
  const visible = useApp((s) => s.routes[s.cursor] === 'adb')
  const [ids, setIds] = useState([1])
  const [tab, choose] = useState(1)
  const next = useRef(2)

  return (
    <>
      <div className="adb-bar">
        {ids.map((id) => (
          <button key={id} aria-pressed={id === tab} onClick={() => choose(id)}>
            Shell {id}
          </button>
        ))}
        <button
          disabled={ids.length >= 6}
          onClick={() => {
            choose(next.current)
            setIds([...ids, next.current++])
          }}
        >
          ＋ 新建
        </button>
        <button
          disabled={ids.length === 1}
          onClick={() => {
            const rest = ids.filter((i) => i !== tab)
            setIds(rest)
            choose(rest[0])
          }}
        >
          关闭终端
        </button>
        <span className="spacer" />
        {serial}
      </div>
      {visible && ids.map((id) => <Console key={id} selected={id === tab} />)}
    </>
  )
}

function Console({ selected }: { selected: boolean }) {
  const [revision, restart] = useState(0)
  const { serial, active } = useContext(Target)
  const ref = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const [ended, end] = useState(false)
  // Console unmounts on leaving ADB. Start only a tab actually visited in this workspace session.
  const [started, start] = useState(false)
  useEffect(() => {
    if (active && selected) start(true)
  }, [active, selected])
  useEffect(() => {
    if (!started) return
    end(false)
    const view = ref.current!
    const id = crypto.randomUUID()
    const terminal = new Terminal({
      fontSize: 14,
      fontFamily: 'Menlo, Consolas, monospace',
      cursorBlink: true,
      scrollback: 8000,
      theme: { background: '#1d2126', foreground: '#e1e5ea' }
    })
    term.current = terminal
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(view)
    const observer = new ResizeObserver(() => {
      if (view.clientWidth && view.clientHeight) {
        fit.fit()
        terminal.focus()
      }
    })
    observer.observe(view)
    const off = bridge.subscribe((data) => {
      if (data.id !== id) return
      if (data.text) terminal.write(data.text)
      if (data.ended) {
        terminal.writeln('\r\n[终端已断开]')
        end(true)
      }
    })
    bridge.start(serial, 'shell', id)
    terminal.onData((text) => bridge.input(id, text))
    terminal.attachCustomKeyEventHandler((e) => {
      if (
        e.type === 'keydown' &&
        (e.metaKey || (e.ctrlKey && e.shiftKey)) &&
        e.key.toLowerCase() === 'c' &&
        terminal.hasSelection()
      ) {
        void window.desktop.copyText(terminal.getSelection())
        return false
      }
      return true
    })
    return () => {
      off()
      bridge.stop(id)
      observer.disconnect()
      terminal.dispose()
      term.current = null
    }
  }, [serial, revision, started])
  useEffect(() => {
    if (active && selected) term.current?.focus()
  }, [selected, active])
  return (
    <div hidden={!selected} className="adb-console">
      <div className="adb-bar">
        <button onClick={() => term.current?.clear()}>清屏</button>
        <button onClick={() => restart((n) => n + 1)}>重新连接</button>
        <button onClick={() => term.current?.selectAll()}>全选</button>
        <button onClick={() => window.desktop.copyText(term.current?.getSelection() || '')}>复制</button>
        <button
          disabled={ended}
          onClick={async () => {
            term.current?.paste(await window.desktop.pasteText())
            term.current?.focus()
          }}
        >
          粘贴
        </button>
        <span className="spacer" />
        <select
          aria-label="快捷命令"
          value=""
          disabled={ended}
          onChange={(e) => {
            term.current?.paste(e.target.value)
            term.current?.focus()
          }}
        >
          <option value="">快捷命令</option>
          <option value="dumpsys battery">电池信息</option>
          <option value="dumpsys meminfo">内存信息</option>
          <option value="getprop">系统属性</option>
          <option value="top">进程监控</option>
          <option value="pm list packages">应用列表</option>
        </select>
      </div>
      <div className="adb-xterm" ref={ref} />
    </div>
  )
}

const levels = 'VDIWEF'
export function Logs() {
  const s = useDevice()
  const [filter, change] = useState('')
  const [tag, setTag] = useState('')
  const [level, setLevel] = useState('V')
  const [wrap, setWrap] = useState(false)
  const [compact, setCompact] = useState(false)
  const [follow, setFollow] = useState(true)
  const [paused, pause] = useState(false)
  const nextId = useRef(0)
  const tail = useRef<string[]>([])
  const [ended, end] = useState(false)
  const [rows, setRows] = useState<(ReturnType<typeof parseLine> & { pkg?: string })[]>([])
  const [pkg, setPkg] = useState('')
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!s.active || paused) return
    // Keep the package seen at capture time. Never relabel older rows after PID reuse.
    let owners: Map<string, string> | undefined
    const firstId = nextId.current
    let closed = false
    let refreshTimer: number
    const loadOwners = async () => {
      const items = await bridge
        .run(s.serial, 'processes')
        .then((result) => result.rows)
        .catch(() => [])
      if (closed) return
      const snapshot = new Map<string, string>()
      for (const row of items) if (row.pkg) snapshot.set(String(row.pid), row.pkg)
      if (!owners && nextId.current > firstId) {
        // Logs can arrive before this connection's first process snapshot.
        setRows((old) => old.map((row) => (row.id >= firstId ? { ...row, pkg: snapshot.get(row.pid) } : row)))
      }
      owners = snapshot
      refreshTimer = window.setTimeout(loadOwners, 10000)
    }
    void loadOwners()
    const id = crypto.randomUUID()
    let buffer = ''
    // logcat -T 300 repeats recent records on each connection. Match only the replay,
    // counting equal lines separately so new duplicates from the live stream survive.
    const replay = new Map<string, number>()
    for (const raw of tail.current) replay.set(raw, (replay.get(raw) ?? 0) + 1)
    let remaining = 300
    end(false)
    const flush = () => {
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop()!.slice(-65536)
      if (!lines.length) return
      const fresh = lines
        .filter((raw) => {
          if (remaining-- <= 0) return true
          const count = replay.get(raw) ?? 0
          if (!count) return true
          replay.set(raw, count - 1)
          return false
        })
        .slice(-5000)
      if (!fresh.length) return
      tail.current = tail.current.concat(fresh).slice(-300)
      const batch = fresh.map((raw) => {
        const row = parseLine(raw, nextId.current++)
        return { ...row, pkg: owners?.get(row.pid) }
      })
      setRows((old) => old.concat(batch).slice(-5000))
    }
    const off = bridge.subscribe((data) => {
      if (data.id !== id) return
      buffer = (buffer + data.text).slice(-4000000)
      if (data.ended) {
        buffer += '\n'
        flush()
        end(true)
      }
    })
    bridge.start(s.serial, 'logcat', id)
    const timer = setInterval(flush, 200)
    return () => {
      closed = true
      clearTimeout(refreshTimer)
      clearInterval(timer)
      off()
      bridge.stop(id)
    }
  }, [s.active, s.serial, s.revision, paused])
  const visible = useMemo(
    () =>
      rows.filter(
        (r) =>
          levels.indexOf(r.level) >= levels.indexOf(level) &&
          matches(r.raw, filter) &&
          matches(r.tag, tag) &&
          matches(r.pkg || '', pkg)
      ),
    [rows, level, filter, tag, pkg]
  )
  useEffect(() => {
    if (follow && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [visible, follow])
  const text = () => visible.map((r) => r.raw).join('\n')
  return (
    <>
      <div className="adb-bar">
        <Filter value={filter} set={change} />
        <Filter value={tag} set={setTag} placeholder="标签" />
        <Filter value={pkg} set={setPkg} placeholder="包名" />
        <select aria-label="最低日志级别" value={level} onChange={(e) => setLevel(e.target.value)}>
          {['Verbose', 'Debug', 'Info', 'Warning', 'Error', 'Fatal'].map((l) => (
            <option key={l} value={l[0]}>
              {l}
            </option>
          ))}
        </select>
        <button onClick={() => pause(!paused)}>{paused ? '继续' : '暂停'}</button>
        <button
          onClick={() => {
            pause(false)
            s.refresh()
          }}
        >
          重连
        </button>
      </div>
      <div className="adb-bar">
        <label>
          <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} />
          自动换行
        </label>
        <label>
          <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} />
          紧凑
        </label>
        <label>
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          跟随
        </label>
        <span className="spacer" />
        <button onClick={() => window.desktop.copyText(text())}>复制</button>
        <button onClick={() => window.desktop.saveText(text(), 'logcat.txt')}>保存</button>
        <button onClick={() => setRows([])}>清屏</button>
        <button
          disabled={s.busy}
          onClick={async () => {
            if (await s.run('clearLogs')) {
              tail.current = []
              setRows([])
              s.refresh()
            }
          }}
        >
          清空设备日志
        </button>
      </div>
      <div className="adb-scroll adb-log" ref={log} style={{ whiteSpace: wrap ? 'pre-wrap' : 'pre' }}>
        {visible.map((row) => (
          <div key={row.id} data-level={row.level}>
            {compact ? row.short : row.raw}
          </div>
        ))}
      </div>
      <Status state={s}>
        {ended ? '日志流已断开' : paused ? '已暂停' : '实时日志'}　{visible.length} / {rows.length}{' '}
        行　最多保留 5000 行
      </Status>
    </>
  )
}
