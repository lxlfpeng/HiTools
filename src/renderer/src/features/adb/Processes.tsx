import { createPortal } from 'react-dom'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { DataGridNode } from 'luna-data-grid'
import LunaDataGrid from 'luna-data-grid/react'
import fileSize from 'licia/fileSize'
import type { AdbResults, Package, ProcessRow } from '../../../../shared/adb'
import { useApp } from '../../store'
import { Menu, type Action } from '../../components/widgets'
import { FlatDialog } from '../../components/FlatDialog'
import { Target, bridge, bytes, Filter, matches, reason, useRead, type ProcessLink } from './common'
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

type Position = { x: number; y: number }
type ProcessInfo = AdbResults['processInfo']

function ProcessDetails({
  row,
  info,
  status,
  close
}: {
  row: ProcessRow
  info?: ProcessInfo
  status: string
  close: () => void
}) {
  const fields = [
    ['进程名称', row.name],
    ['包名', row.pkg],
    ['PID', row.pid],
    ['UID', row.uid],
    ['用户', row.user],
    ['父进程 PID', info?.parent],
    ['线程数', info?.threads],
    ['状态', info?.state],
    ['CPU 占用', row.cpu == null ? undefined : row.cpu.toFixed(1) + '%'],
    ['CPU 时间', row.time],
    ['驻留内存', bytes(row.rss)]
  ]
  return (
    <FlatDialog title="进程详情" width={440} onCancel={close}>
      <dl className="process-details">
        {fields.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value ?? '—'}</dd>
          </div>
        ))}
      </dl>
      {status && <p className="adb-tip">{status}</p>}
    </FlatDialog>
  )
}

export function Processes() {
  const { navigate } = useContext(Target)
  const [overlay, show] = useState<Position | 'details'>()
  const [info, setInfo] = useState<ProcessInfo>()
  const [failure, fail] = useState('')
  const theme = useApp((s) => (s.prefs.theme === 'system' ? 'auto' : s.prefs.theme))
  const [cols] = useState(columns)
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState(() => localStorage.getItem(onlyKey) === 'true')
  const [key, select] = useState('')
  function selectRow(node: DataGridNode | DataGridNode[]) {
    select(String((Array.isArray(node) ? node[0] : node).data.identity))
  }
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
      result.push({ ...row, row, app, cpu, res: memory, name: processName(row, name, app) })
    }
    return result
  }, [s.data, user, apps, query, only, packageRevision])
  const selected = list.find((p) => p.identity === key)
  const current = selected?.row
  const inspecting = !!(s.active && current && overlay)
  useEffect(() => {
    if (!s.active || !current) show(undefined)
  }, [s.active, current])
  useEffect(() => {
    setInfo(undefined)
    fail('')
    if (!inspecting || !user) return
    let closed = false
    bridge
      .run(serial, 'processInfo', key, user)
      .then((result) => {
        if (!closed) setInfo(result)
      })
      .catch((e) => {
        if (!closed) fail(reason(e))
      })
    return () => {
      closed = true
    }
  }, [serial, user, key, inspecting])
  function jump(page: ProcessLink['page']) {
    if (current && user)
      navigate?.({ page, row: current, user, path: info?.path, system: selected?.app?.system })
  }
  const noApp = !current ? '请先选择进程' : !current.pkg ? '无法核实当前用户下的应用归属' : ''
  const pending = noApp || failure || (!info ? '正在检查设备权限…' : '')
  const launchTip = pending || (!info?.canLaunch ? '未找到可启动的桌面入口' : '')
  function menu(row: ProcessRow): Action[] {
    const copy = (title: string, value?: string): Action => ({
      title,
      disabled: !value,
      tip: value || (title === '复制 UID' ? '设备未提供数字 UID' : noApp),
      run: () => {
        if (value)
          void s.perform(async () => {
            await window.desktop.copyText(value)
            return '已' + title
          })
      }
    })
    return [
      { title: '查看进程详情', run: () => show('details') },
      { title: '查看日志', tip: '按 PID ' + row.pid + ' 过滤', run: () => jump('日志') },
      { title: '性能监控', run: () => jump('性能') },
      { title: '查看应用', disabled: !row.pkg, tip: noApp || row.pkg, run: () => jump('应用') },
      {
        title: '打开数据目录',
        disabled: !!pending || !info?.path,
        tip: pending || info?.path || '目录不可访问，需要 root 或可调试应用',
        run: () => jump('文件')
      },
      null,
      copy('复制包名', row.pkg),
      copy('复制进程名', row.name),
      copy('复制 PID', String(row.pid)),
      copy('复制 UID', row.uid),
      null,
      {
        title: '启动应用',
        disabled: !!launchTip,
        tip: launchTip,
        run: () => void s.run('launchProcess', key, user, true)
      },
      {
        title: '重启应用',
        disabled: !!launchTip,
        tip: launchTip || '停止所有进程后重新启动应用',
        run: () => void s.run('restartProcess', key, user, true)
      },
      null,
      {
        title: '结束进程',
        disabled: !!pending || !info?.canEnd,
        tip: pending || (info?.canEnd ? '仅结束 PID ' + row.pid : '权限不足或无法核实进程启动时间'),
        run: () => void s.run('endProcess', key, user, true)
      },
      {
        title: '停止应用',
        disabled: !row.pkg,
        tip: noApp || '停止应用的所有进程',
        run: () => void s.run('stopProcess', key, user, true)
      }
    ]
  }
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
        <button className="process-action" disabled={s.busy || !current} onClick={() => jump('日志')}>
          查看日志
        </button>
        <button className="process-action" disabled={s.busy || !current} onClick={() => jump('性能')}>
          性能监控
        </button>
        <button
          className="process-action stop-process"
          title={noApp || '停止应用的所有进程'}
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
          onSelect={selectRow}
          onDeselect={() => select('')}
          onDoubleClick={(_, node) => {
            if (s.busy) return
            selectRow(node)
            show('details')
          }}
          onContextMenu={(e, node) => {
            if (s.busy) return
            selectRow(node)
            show({ x: e.clientX, y: e.clientY })
          }}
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
      {s.active &&
        current &&
        overlay &&
        (overlay === 'details' ? (
          <ProcessDetails
            row={current}
            info={info}
            status={failure || (info ? '' : '正在读取…')}
            close={() => show(undefined)}
          />
        ) : (
          createPortal(
            <Menu popup={{ ...overlay, items: menu(current) }} close={() => show(undefined)} />,
            document.querySelector('.shell')!
          )
        ))}
      <div className="adb-status" role="status">
        <span title={s.error || current?.pkg} className={s.error ? 'error' : ''}>
          {s.error ||
            (s.busy ? '正在执行…' : !s.data && s.reading ? '正在读取…' : '共 ' + list.length + ' 个进程')}
        </span>
        {!s.busy && !s.error && s.message && <span>{s.message}</span>}
      </div>
    </div>
  )
}
