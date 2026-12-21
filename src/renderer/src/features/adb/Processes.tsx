import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import LunaDataGrid from 'luna-data-grid/react'
import fileSize from 'licia/fileSize'
import type { Package, ProcessRow } from '../../../../shared/adb'
import { useApp } from '../../store'
import { bridge, Filter, matches, useRead } from './common'
import { packageIcon } from './PackageViews'
import './processes.scss'

const onlyKey = 'adb.process.onlyPackage'
const timeSeconds = (value: string) =>
  value === '—' ? -1 : value.split(':').reduce((n, part) => n * 60 + Number(part), 0)
const cpuValue = (value: string) => (value === '—' ? -1 : Number(value))
// Luna renders each cell via toString() and passes its value to the comparator.
type MemoryCell = { bytes: number; toString: () => string }
function columns() {
  return [
    { id: 'name', title: '进程名称', weight: 30 },
    { id: 'cpu', title: '% CPU', comparator: (a: string, b: string) => cpuValue(a) - cpuValue(b) },
    { id: 'time', title: 'CPU 时间', comparator: (a: string, b: string) => timeSeconds(a) - timeSeconds(b) },
    { id: 'res', title: '内存', comparator: (a: MemoryCell, b: MemoryCell) => a.bytes - b.bytes },
    { id: 'pid', title: 'PID', comparator: (a: string, b: string) => Number(a) - Number(b) },
    { id: 'user', title: '用户' }
  ].map((column) => ({ weight: 10, sortable: true, ...column }))
}

function processName(row: ProcessRow, name: string, app?: Package) {
  if (!app) return name
  const label = document.createElement('span')
  label.title = row.name
  label.append(packageIcon(app), name)
  return label
}

export function Processes() {
  const theme = useApp((s) => (s.prefs.theme === 'system' ? 'auto' : s.prefs.theme))
  const [cols] = useState(columns)
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState(() => localStorage.getItem(onlyKey) === 'true')
  const [key, select] = useState('')
  const [auto, setAuto] = useState(true)
  const s = useRead('processes', 'top', auto ? 5000 : 0)
  const { serial, revision } = s
  const user = s.data?.user
  const packageRevision = s.data?.packageRevision
  const [apps, setApps] = useState<{ user: string; packageRevision?: number; items: Map<string, Package> }>()
  // Show the first sample immediately. Labels and icons are independent of the 5s poll.
  useEffect(() => {
    if (!user) return
    let closed = false
    bridge
      .run(serial, 'processApps')
      .then((result) => {
        if (!closed && user === result.user)
          setApps({ user, packageRevision, items: new Map(result.rows.map((app) => [app.id, app])) })
      })
      .catch(() => {
        // Process monitoring is still available on devices without package metadata.
      })
    return () => {
      closed = true
    }
  }, [serial, user, revision, packageRevision])

  // A phone-side launch can thaw an app between two top samples. Only recheck
  // affected packages, once per new process, instead of fetching every icon.
  const observed = useRef(new Set<string>())
  useEffect(() => {
    if (!s.active || !user || apps?.user !== user || apps.packageRevision !== packageRevision) {
      observed.current.clear()
      return
    }
    const identities = new Set<string>()
    const changed = new Set<string>()
    for (const row of s.data?.rows ?? []) {
      if (!row.pkg || apps.items.get(row.pkg)?.enabled !== false) continue
      identities.add(row.identity)
      if (!observed.current.has(row.identity)) changed.add(row.pkg)
    }
    observed.current = identities
    for (const id of changed) {
      const previous = apps.items.get(id)
      bridge
        .run(serial, 'app', id, user)
        .then((latest) => {
          setApps((current) => {
            if (!current || current.user !== user || current.items.get(id) !== previous) return current
            const items = new Map(current.items)
            if (latest) items.set(id, latest)
            else items.delete(id)
            return { ...current, items }
          })
        })
        .catch(() => {
          for (const row of s.data?.rows ?? []) if (row.pkg === id) observed.current.delete(row.identity)
        })
    }
  }, [s.active, s.data, serial, user, apps, packageRevision])

  const list = useMemo(() => {
    const result = []
    for (const row of s.data?.rows || []) {
      if (only && !row.pkg) continue
      const app =
        row.pkg && apps && apps.user === user && apps.packageRevision === packageRevision
          ? apps.items.get(row.pkg)
          : undefined
      const name = app?.label ? app.label + row.name.slice(app.id.length) : row.name
      const cpu = row.cpu?.toFixed(1) ?? '—'
      const res = row.res ?? fileSize(row.rss)
      if (!matches([row.name, name, row.pid, row.user, cpu, row.time, res].join(' '), query)) continue
      const memory: MemoryCell = { bytes: row.rss, toString: () => res }
      result.push({ ...row, cpu, res: memory, name: processName(row, name, app) })
    }
    return result
  }, [s.data, user, apps, query, only, packageRevision])
  const current = list.find((p) => p.identity === key)
  return (
    <div className="device-processes">
      <div className="device-toolbar">
        <Filter value={query} set={setQuery} />
        <label>
          <input
            type="checkbox"
            checked={only}
            onChange={(e) => {
              setOnly(e.target.checked)
              localStorage.setItem(onlyKey, String(e.target.checked))
            }}
          />
          仅显示应用
        </label>
        <span className="spacer" />
        <label>
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          自动刷新
        </label>
        <button title="刷新" disabled={s.busy || s.reading} onClick={s.refresh}>
          <RefreshCw />
        </button>
        <i />
        <button
          className="stop-process"
          disabled={s.busy || !current?.pkg}
          onClick={() => s.run('stopProcess', current?.identity, user, true)}
        >
          停止应用
        </button>
      </div>
      <div className="device-list">
        <LunaDataGrid
          theme={theme}
          columns={cols}
          data={list}
          uniqueId="identity"
          selectable
          onSelect={(node) => select(String((Array.isArray(node) ? node[0] : node).data.identity))}
          onDeselect={() => select('')}
          onCreate={(grid) => {
            grid.fit()
            // Luna exposes sort order via its header. Initialize it before the first sample.
            const memory = grid.container.querySelector<HTMLElement>('th[data-id="res"]')!
            memory.dataset.order = 'descending'
            memory.click()
            const observer = new ResizeObserver(() => grid.fit())
            observer.observe(grid.container.parentElement!)
            grid.on('destroy', () => observer.disconnect())
          }}
        />
        {!s.reading && !s.error && !list.length && <div className="device-placeholder">没有匹配的进程</div>}
      </div>
      <div className="adb-status" role="status">
        <span title={s.error || current?.pkg} className={s.error ? 'error' : ''}>
          {s.error ||
            (s.busy ? '正在执行…' : !s.data && s.reading ? '正在读取…' : '共 ' + list.length + ' 个进程')}
        </span>
      </div>
    </div>
  )
}
