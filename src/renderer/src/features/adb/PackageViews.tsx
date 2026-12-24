import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Check } from 'lucide-react'
import LunaIconList from 'luna-icon-list/react'
import type { DataGridNode, IColumn } from 'luna-data-grid'
import LunaDataGrid from 'luna-data-grid/react'
import escape from 'licia/escape'
import dateFormat from 'licia/dateFormat'
import fileSize from 'licia/fileSize'
import 'luna-icon-list/css'
import 'luna-data-grid/css'
import 'luna-menu/css'
import type { Package } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { useApp } from '../../store'
import { useRead } from './common'
import { iconUrl } from './iconUrl'
import { useDragSelection } from './useDragSelection'
import './applications.scss'

export function packageStatus(app: Package) {
  if (!app.enabled && app.frozen === null) return '速冻状态未知'
  return app.enabled ? '已启用' : app.frozen ? '已速冻' : '已禁用'
}

export function packageIcon(app: Package) {
  const wrapper = document.createElement('span')
  wrapper.className = 'package-icon'
  wrapper.dataset.state = packageStatus(app)
  wrapper.title = packageStatus(app)
  const img = document.createElement('img')
  img.src = iconUrl(app)
  img.alt = ''
  wrapper.append(img)
  return wrapper
}
const date = (ms?: number) => (ms ? dateFormat(new Date(ms), 'yyyy-mm-dd HH:MM:ss') : '—')
const size = (bytes?: number) => (bytes == null ? '—' : fileSize(bytes))
const sizeCmp = (a: string, b: string) => fileSize(a) - fileSize(b)
const columnsKey = 'adb.application.columns'
function columns(): IColumn[] {
  const defaults: IColumn[] = [
    { id: 'label', title: '名称', weight: 20 },
    { id: 'packageName', title: '包名', weight: 25 },
    { id: 'versionName', title: '版本' },
    { id: 'minSdkVersion', title: '最低 SDK' },
    { id: 'targetSdkVersion', title: '目标 SDK', visible: false },
    { id: 'storageUsage', title: '存储占用', comparator: sizeCmp },
    { id: 'appSize', title: '应用大小', comparator: sizeCmp, visible: false },
    { id: 'dataSize', title: '数据大小', comparator: sizeCmp, visible: false },
    { id: 'cacheSize', title: '缓存大小', comparator: sizeCmp, visible: false },
    { id: 'enabled', title: '状态' },
    { id: 'firstInstallTime', title: '首次安装', weight: 15, visible: false },
    { id: 'lastUpdateTime', title: '最后更新', weight: 15, visible: false }
  ]
  let saved: IColumn[] = []
  try {
    const items = JSON.parse(localStorage.getItem(columnsKey) || '[]')
    if (Array.isArray(items)) saved = items
  } catch {}
  const result = defaults.map((column) => {
    const prev = saved.find((item) => item?.id === column.id)
    return {
      ...column,
      sortable: true,
      visible: typeof prev?.visible === 'boolean' ? prev.visible : column.visible !== false,
      weight:
        prev?.weight && Number.isFinite(prev.weight) && prev.weight > 0 ? prev.weight : column.weight || 10
    }
  })
  if (!result.some((column) => column.visible)) result[0].visible = true
  return result
}

type ViewProps = {
  active: boolean
  list: Package[]
  selected: string[]
  select: (ids: string[]) => void
  launch: (id: string, element?: HTMLElement) => void
  menu: (e: MouseEvent, ids: string[]) => void
}

export function PackageIcons({
  active,
  list,
  selected,
  select,
  launch,
  menu,
  itemSize
}: ViewProps & { itemSize: number }) {
  const root = useRef<HTMLDivElement>(null)
  const anchor = useRef<string>('')
  const tiles = useRef(new Map<string, HTMLElement>())
  const icons = useMemo(
    () =>
      list.map((app) => ({
        src: iconUrl(app),
        name: escape(app.label || app.id),
        style: { borderRadius: '20%' }
      })),
    [list]
  )
  const { startDrag, dragged, cancelDrag } = useDragSelection({
    list: false,
    locked: !active,
    content: icons,
    getItems: () => Array.from(tiles.current, ([value, container]) => ({ value, container })),
    getSelection: () => selected,
    select: (next) => {
      anchor.current = next[0] || ''
      select(next)
    }
  })
  // Luna's icon list only tracks one selected icon. Keep selection by package ID
  // so new batches, filtering and size changes don't rebuild icons on each click.
  useEffect(() => {
    const elements = tiles.current
    elements.clear()
    root.current?.querySelectorAll<HTMLElement>('.luna-icon-list-item').forEach((tile, index) => {
      const app = list[index]
      tile.dataset.package = app.id
      tile.dataset.state = packageStatus(app)
      tile.title = (app.label || app.id) + ' · ' + packageStatus(app)
      tile.setAttribute('aria-description', packageStatus(app))
      tile.setAttribute('role', 'option')
      tile.setAttribute('aria-selected', 'false')
      elements.set(app.id, tile)
    })
    if (!elements.has(anchor.current)) anchor.current = ''
  }, [list])
  useEffect(() => {
    const elements = tiles.current
    for (const id of selected) elements.get(id)?.setAttribute('aria-selected', 'true')
    return () => {
      for (const id of selected) elements.get(id)?.setAttribute('aria-selected', 'false')
    }
  }, [list, selected])
  function tileFor(target: EventTarget) {
    return (target as HTMLElement).closest<HTMLElement>('.luna-icon-list-item')
  }
  function pick(id: string, e: React.MouseEvent) {
    if (!id) {
      anchor.current = ''
      select([])
      return
    }
    const toggle = e.metaKey || e.ctrlKey
    const start = list.findIndex((item) => item.id === anchor.current)
    if (e.shiftKey && start >= 0) {
      const end = list.findIndex((item) => item.id === id)
      const range = list.slice(Math.min(start, end), Math.max(start, end) + 1).map((item) => item.id)
      select(toggle ? [...new Set([...selected, ...range])] : range)
      return
    }
    // Keep the second click of a launch double-click on the target app.
    const next =
      selected.includes(id) && (toggle || e.detail !== 2)
        ? selected.filter((key) => key !== id)
        : toggle
          ? [...selected, id]
          : [id]
    anchor.current = next.includes(id) ? id : next.at(-1) || ''
    select(next)
  }
  return (
    <div
      ref={root}
      className="package-icons"
      role="listbox"
      aria-label="应用图标"
      aria-multiselectable="true"
      tabIndex={0}
      onPointerDownCapture={startDrag}
      onDragStartCapture={(e) => e.preventDefault()}
      onClickCapture={(e) => {
        if (dragged.current) return
        root.current?.focus({ preventScroll: true })
        pick(tileFor(e.target)?.dataset.package || '', e)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          cancelDrag.current?.()
          anchor.current = ''
          select([])
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
          e.preventDefault()
          select(list.map((item) => item.id))
        }
      }}
      onContextMenuCapture={(e) => {
        const id = tileFor(e.target)?.dataset.package
        if (!id) return
        e.preventDefault()
        e.stopPropagation()
        const ids = selected.includes(id) ? selected : [id]
        if (ids !== selected) {
          anchor.current = id
          select(ids)
        }
        menu(e.nativeEvent, ids)
      }}
      onDoubleClickCapture={(e) => {
        if (dragged.current) return
        const tile = tileFor(e.target)
        if (tile?.dataset.package && !e.shiftKey && !e.ctrlKey && !e.metaKey)
          launch(tile.dataset.package, tile)
      }}
    >
      <LunaIconList icons={icons} size={itemSize} selectable={false} />
    </div>
  )
}

function row(app: Package) {
  const label = document.createElement('span')
  label.append(packageIcon(app), app.label || app.id)
  const { appSize, dataSize, cacheSize } = app
  return {
    label,
    packageName: app.id,
    versionName: app.version || '—',
    minSdkVersion: app.minSdk ?? '—',
    targetSdkVersion: app.targetSdk ?? '—',
    storageUsage:
      appSize == null && dataSize == null && cacheSize == null
        ? '—'
        : size((appSize ?? 0) + (dataSize ?? 0) + (cacheSize ?? 0)),
    appSize: size(appSize),
    dataSize: size(dataSize),
    cacheSize: size(cacheSize),
    enabled: packageStatus(app),
    firstInstallTime: date(app.installed),
    lastUpdateTime: date(app.updated)
  }
}
const rowIds = (node: DataGridNode | DataGridNode[]) =>
  (Array.isArray(node) ? node : [node]).map((row) => String(row.data.packageName))
// Luna exposes row toggling through its modifier-click gesture. Route a plain
// repeat click through that path so its range anchor and selection stay in sync.
function toggleSelectedRow(event: MouseEvent) {
  if (event.button !== 0 || event.detail === 2 || event.shiftKey || event.ctrlKey || event.metaKey) return
  const row = (event.target as Element).closest('tr.luna-data-grid-selected')
  if (!row) return
  event.stopPropagation()
  row.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
}

// Luna exposes neither sorted virtual rows nor a bulk selection setter in its
// public types. Use its own selection path to keep Shift and right-click in sync.
type SelectionGrid = {
  container: HTMLElement
  displayNodes: DataGridNode[]
  selectionAnchor: DataGridNode | null
  getSelected: () => DataGridNode[]
  setSelectedNodes: (nodes: DataGridNode[]) => void
}

export function PackageList({ active, list, selected, select, launch, menu }: ViewProps) {
  const theme = useApp((s) => (s.prefs.theme === 'system' ? 'auto' : s.prefs.theme))
  const [cols] = useState(columns)
  const data = useMemo(() => list.map(row), [list])
  const gridRef = useRef<SelectionGrid>(null)
  function selectRows(nodes: DataGridNode[]) {
    const grid = gridRef.current!
    grid.selectionAnchor = nodes[0] ?? null
    grid.setSelectedNodes(nodes)
  }
  const { startDrag, dragged, cancelDrag } = useDragSelection({
    list: true,
    locked: !active,
    content: data,
    getItems: () => gridRef.current!.displayNodes.map((node) => ({ container: node.container, value: node })),
    getSelection: () => gridRef.current!.getSelected(),
    select: selectRows
  })
  // Luna throttles row rendering. Wait for the exact linked row to be mounted
  // before syncing its native selection through the normal click handler.
  useEffect(() => {
    if (!gridRef.current || data.length !== 1 || selected[0] !== data[0].packageName) return
    const label = data[0].label
    const sync = () => {
      if (!label.isConnected) return false
      if (!label.closest('tr.luna-data-grid-selected')) label.click()
      return true
    }
    if (sync()) return
    const observer = new MutationObserver(() => {
      if (sync()) observer.disconnect()
    })
    observer.observe(gridRef.current.container, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [data, selected])
  return (
    <div
      className="package-list"
      onPointerDownCapture={startDrag}
      onDragStartCapture={(e) => e.preventDefault()}
      onClickCapture={(e) => {
        if (dragged.current && e.detail) e.stopPropagation()
      }}
      onDoubleClickCapture={(e) => {
        if (dragged.current) e.stopPropagation()
      }}
      onKeyDownCapture={(e) => {
        if (e.key === 'Escape') {
          cancelDrag.current?.()
          selectRows([])
        }
      }}
    >
      <LunaDataGrid
        theme={theme}
        columns={cols}
        data={data}
        uniqueId="packageName"
        selectable
        multiSelections
        headerContextMenu
        onCreate={(grid) => {
          gridRef.current = grid as unknown as SelectionGrid
          grid.fit()
          const observer = new ResizeObserver(() => grid.fit())
          observer.observe(grid.container.parentElement!)
          grid.container.addEventListener('click', toggleSelectedRow, true)
          grid.on('destroy', () => {
            observer.disconnect()
            grid.container.removeEventListener('click', toggleSelectedRow, true)
          })
        }}
        onColumnChange={() =>
          localStorage.setItem(
            columnsKey,
            JSON.stringify(cols.map(({ id, visible, weight }) => ({ id, visible, weight })))
          )
        }
        onSelect={(node) => select(rowIds(node))}
        onDeselect={() => select([])}
        onDoubleClick={(e, node) => {
          if (e.shiftKey || e.ctrlKey || e.metaKey) return
          const row = Array.isArray(node)
            ? node.find((item) => item.container.contains(e.target as Node))
            : node
          if (row) launch(String(row.data.packageName))
        }}
        onContextMenu={(e, node) => menu(e, rowIds(node))}
      />
    </div>
  )
}

function CopyValue({ name, value }: { name: string; value?: number | string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(timer)
  }, [copied])
  if (value == null || value === '—') return <span>—</span>
  return (
    <button
      className="package-copy"
      title={'复制' + name}
      onClick={async () => {
        await window.desktop.copyText(String(value))
        setCopied(true)
      }}
    >
      <span>{value}</span>
      {copied ? <Check size={13} /> : <Copy size={13} />}
    </button>
  )
}

export function PackageDialog({ info, close }: { info: Package; close: () => void }) {
  const [expanded, expand] = useState(false)
  const state = useRead('appInfo', info.id, 0, !expanded)
  const details = {
    状态: packageStatus(info),
    系统应用: info.system ? '是' : '否',
    '最低 SDK': info.minSdk,
    '目标 SDK': info.targetSdk,
    首次安装: date(info.installed),
    最后更新: date(info.updated),
    'APK 大小': size(info.apkSize),
    应用大小: size(info.appSize),
    数据大小: size(info.dataSize),
    缓存大小: size(info.cacheSize),
    '签名 MD5': info.signature
  }
  return (
    <FlatDialog title="应用信息" width={expanded ? 640 : 452} onCancel={close}>
      <div className="package-summary">
        <span className="package-icon" data-state={packageStatus(info)}>
          <img src={iconUrl(info)} alt="" />
        </span>
        <div>
          <strong>{info.label || info.id}</strong>
          <CopyValue name="包名" value={info.id} />
          <CopyValue name="版本" value={info.version} />
        </div>
      </div>
      {info.partial && (
        <p className="adb-tip">应用服务暂时不可用，名称、版本和大小等信息可能来自上次读取。</p>
      )}
      {info.frozen === null && (
        <p className="adb-tip">无法确认应用是否已速冻，已暂停启用操作。请刷新列表重试。</p>
      )}
      {expanded ? (
        <pre className="flat-description">{state.error || state.data || '正在读取…'}</pre>
      ) : (
        <div className="package-details">
          {Object.entries(details).map(([name, value]) => (
            <div key={name}>
              <span>{name}</span>
              <CopyValue name={name} value={value} />
            </div>
          ))}
        </div>
      )}
      <div className="adb-bar">
        <button onClick={() => expand(!expanded)}>{expanded ? '收起详情' : '查看系统详情'}</button>
      </div>
    </FlatDialog>
  )
}
