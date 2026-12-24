import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../../store'
import {
  Info,
  Copy,
  Ban,
  CheckCircle,
  Trash2,
  Eraser,
  PackageSearch,
  ShieldCheck,
  Settings,
  FolderOpen,
  Logs,
  Activity,
  PanelsTopLeft,
  Link2,
  SlidersHorizontal,
  Download,
  Play,
  Square,
  PackagePlus,
  LayoutGrid,
  List,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type { Package, PackageAction, InstallOptions } from '../../../../shared/adb'
import { at, Menu, type Popup, type Action } from '../../components/widgets'
import { Target, Filter, matches, Refresh, Status } from './common'
import { PackageDialog, PackageIcons, PackageList, packageStatus } from './PackageViews'
import { AppToolDialog, InstallDialog, type AppPanel } from './AppToolDialogs'
import { usePackages } from './usePackages'

const installDefaults: InstallOptions = { replace: true, test: false, downgrade: false, split: false }
const layoutKey = 'adb.application.layout'
function preferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(layoutKey) || '{}')
    return {
      all: saved.all === true,
      grid: saved.grid !== false,
      size: Number.isInteger(saved.size) && saved.size >= 32 && saved.size <= 256 ? Number(saved.size) : 48
    }
  } catch {
    return { all: false, grid: true, size: 48 }
  }
}
export function Applications() {
  const [initial] = useState(preferences)
  const [all, setAll] = useState(initial.all)
  const [grid, setGrid] = useState(initial.grid)
  const [size, setSize] = useState(initial.size)
  const [query, setQuery] = useState('')
  const [selected, select] = useState<string[]>([])
  const [detailId, show] = useState<string>()
  const [popup, setPopup] = useState<Popup>()
  const [drop, setDrop] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const { link, navigate } = useContext(Target)
  const [tool, openTool] = useState<{ title: AppPanel; pkg: string }>()
  const [installOpen, showInstall] = useState(false)
  const [options, setOptions] = useState(installDefaults)
  const customInstall = options.split || options.downgrade || options.test || !options.replace
  const [focus, setFocus] = useState(link)
  const includeSystem = all || !!(focus && focus.system !== false)
  const s = usePackages(includeSystem, detailId)
  const info = detailId && s.data?.rows.find((row) => row.id === detailId)
  const user = s.data?.user
  useEffect(() => {
    localStorage.setItem(layoutKey, JSON.stringify({ all, grid, size }))
  }, [all, grid, size])
  useLayoutEffect(() => {
    select([])
  }, [user, grid])
  useLayoutEffect(() => {
    show(undefined)
    openTool(undefined)
    showInstall(false)
    setPopup(undefined)
    setDrop(false)
  }, [user, grid, s.active])
  useLayoutEffect(() => {
    setOptions(installDefaults)
  }, [s.serial, s.sessionId])
  useLayoutEffect(() => {
    const pkg = link?.row?.pkg
    if (!pkg || !link) return
    if (s.data && !s.reading && !s.busy && !s.data.rows.some((item) => item.id === pkg)) s.refresh()
    setFocus(link)
    setQuery(pkg)
    select([])
  }, [link])
  const list = useMemo(
    () =>
      (s.data?.rows || []).filter((app) =>
        focus
          ? focus.user === user && app.id === focus.row?.pkg
          : matches(app.id + ' ' + (app.label || ''), query)
      ),
    [query, s.data, focus, user]
  )
  useLayoutEffect(() => {
    const visible = new Set(list.map((item) => item.id))
    select((prev) => (prev.every((id) => visible.has(id)) ? prev : prev.filter((id) => visible.has(id))))
  }, [list])
  useEffect(() => {
    if (!focus || s.reading || !user) return
    if (focus.user !== user) {
      setFocus(undefined)
      setQuery('')
      return
    }
    if (list.length !== 1) return
    select([list[0].id])
  }, [focus, s.reading, user, list, grid])
  function packagesFor(ids: string[]) {
    const keys = new Set(ids)
    return list.filter((item) => keys.has(item.id))
  }
  const chosen = useMemo(() => packagesFor(selected), [selected, list])
  const multiple = chosen.length > 1
  const app = chosen.length === 1 ? chosen[0] : undefined
  const unknown = list.filter((item) => item.frozen === null).length
  function copyNames(ids: string[]) {
    void window.desktop.copyText(ids.join('\n'))
  }
  const canZoom = grid && list.length > 0
  function analyze(item: Package) {
    if (!user || s.sessionId === undefined || s.reading || s.busy || !s.active) return
    useApp.setState({ pendingApk: { serial: s.serial, sessionId: s.sessionId, user, pkg: item.id } })
    useApp.getState().go('apk')
  }
  function actions(ids: string[]): Action[] {
    const targets = packagesFor(ids)
    if (!targets.length || targets.length !== ids.length) return []
    const item = targets.length === 1 ? targets[0] : undefined
    const disabled = s.busy || s.reading
    const hasEnabled = targets.some((target) => target.enabled)
    const hasDisabled = targets.some((target) => !target.enabled && target.frozen === false)
    function act(action: PackageAction) {
      if (item) void s.operate(action, item)
      else
        void s.batch(
          action,
          targets.map((target) => target.id)
        )
    }
    const items: Action[] = []
    if (item)
      items.push({ title: '应用信息', icon: <Info size={15} />, disabled: s.busy, run: () => show(item.id) })
    items.push(
      {
        title: item ? '复制包名' : '复制选中包名（' + ids.length + '）',
        icon: <Copy size={15} />,
        run: () => copyNames(ids)
      },
      null,
      item?.frozen
        ? { title: '解冻并启动', icon: <Play size={14} />, disabled, run: () => void s.operate('thaw', item) }
        : {
            title: '启动',
            icon: <Play size={14} />,
            disabled: disabled || !hasEnabled,
            run: () => act('launch')
          },
      { title: '停止', icon: <Square size={13} />, disabled, run: () => act('stop') }
    )
    if (hasEnabled)
      items.push({ title: '禁用', icon: <Ban size={15} />, disabled, run: () => act('disable') })
    if (hasDisabled)
      items.push({ title: '启用', icon: <CheckCircle size={15} />, disabled, run: () => act('enable') })
    items.push({ title: '清除数据', icon: <Eraser size={15} />, disabled, run: () => act('clear') }, null)
    if (item)
      items.push({
        title: '分析应用',
        icon: <PackageSearch size={14} />,
        tip: '读取主包和全部分包，前往 APK 分析',
        disabled,
        run: () => analyze(item)
      })
    items.push({
      title: '导出 APK',
      icon: <Download size={14} />,
      tip: '单包导出为 APK，拆分应用导出为 APKS',
      disabled,
      run: () => act('exportApk')
    })
    if (item && !disabled) items.push(null, ...tools(item))
    items.push(null, { title: '卸载', icon: <Trash2 size={15} />, disabled, run: () => act('uninstall') })
    return items
  }
  function tools(item: Package): Action[] {
    if (!user) return []
    const pkg = item.id
    const open = (title: AppPanel) => () => openTool({ title, pkg })
    const jump = (page: '日志' | '性能') => () => navigate?.({ page, pkg, user })
    return [
      { title: '应用权限管理', icon: <ShieldCheck size={15} />, run: open('应用权限管理') },
      {
        title: '打开应用设置',
        icon: <Settings size={15} />,
        run: () => void s.run('appSettings', pkg, user)
      },
      { title: '打开应用目录', icon: <FolderOpen size={15} />, run: open('打开应用目录') },
      null,
      { title: '查看应用日志', icon: <Logs size={15} />, run: jump('日志') },
      { title: '查看应用性能', icon: <Activity size={15} />, run: jump('性能') },
      { title: 'Activity 管理', icon: <PanelsTopLeft size={15} />, run: open('Activity 管理') },
      {
        title: 'Deep Link 调试',
        icon: <Link2 size={15} />,
        run: open('Deep Link 调试'),
        disabled: !item.enabled
      }
    ]
  }
  function zoom(direction: number) {
    setSize((current) =>
      direction === 0 ? 48 : Math.min(256, Math.max(32, Math.round(current * (direction > 0 ? 1.2 : 0.8))))
    )
  }
  useEffect(() => {
    const body = container.current
    if (!body || !grid || !s.active || info || popup) return
    function wheel(event: WheelEvent) {
      if (!event.metaKey && !event.ctrlKey) return
      event.preventDefault()
      if (event.deltaY) zoom(-event.deltaY)
    }
    function key(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        !['+', '=', '-', '0'].includes(event.key) ||
        document.querySelector('dialog[open]') ||
        event.target instanceof HTMLInputElement
      )
        return
      event.preventDefault()
      zoom(event.key === '0' ? 0 : event.key === '-' ? -1 : 1)
    }
    body.addEventListener('wheel', wheel, { passive: false })
    window.addEventListener('keydown', key)
    return () => {
      body.removeEventListener('wheel', wheel)
      window.removeEventListener('keydown', key)
    }
  }, [grid, s.active, info, popup])
  function menu(e: MouseEvent | React.KeyboardEvent<HTMLDivElement>, ids: string[]) {
    e.preventDefault()
    if (!s.active || s.busy || !user || !ids.length) return
    const items = actions(ids)
    if (!items.length) return
    if ('key' in e) {
      const anchor = e.currentTarget.querySelector<HTMLElement>(
        '[aria-selected="true"], tr.luna-data-grid-selected'
      )
      setPopup(at(anchor ?? e.currentTarget, items))
    } else {
      setPopup({ x: e.clientX, y: e.clientY, items })
    }
  }
  const view = {
    active: s.active,
    list,
    select,
    menu,
    selected,
    launch: (key: string, element?: HTMLElement) => {
      const item = list.find((row) => row.id === key)
      if (!s.active || s.reading || s.busy || !item?.enabled) return
      void s.operate('launch', item)
      const body = container.current
      if (!element || !body) return
      const rect = element.getBoundingClientRect()
      const parent = body.getBoundingClientRect()
      const effect = document.createElement('div')
      effect.className = 'app-launch'
      Object.assign(effect.style, {
        left: rect.left - parent.left + 'px',
        top: rect.top - parent.top + 'px',
        width: rect.width + 'px'
      })
      body.append(effect)
      effect.animate(
        [
          { opacity: 1, transform: 'scale(.1)' },
          { opacity: 0, transform: 'scale(4)' }
        ],
        { duration: 300, easing: 'ease-out' }
      ).onfinish = () => effect.remove()
    }
  }
  return (
    <>
      <div className="adb-bar">
        <Filter
          value={query}
          set={(value) => {
            setFocus(undefined)
            setQuery(value)
          }}
          placeholder="过滤名称或包名"
        />
        <label>
          <input
            type="checkbox"
            checked={includeSystem}
            disabled={s.busy}
            onChange={(e) => {
              setFocus(undefined)
              setAll(e.target.checked)
              select([])
            }}
          />
          系统应用
        </label>
        <Refresh state={s} />
        <div className="app-install">
          <button
            disabled={s.busy || s.reading || !user}
            title={options.split ? '选择同一应用的主包与分包' : '选择 APK 或 APKS 文件'}
            onClick={() => s.install(options)}
          >
            <PackagePlus size={15} />
            {options.split ? '合并安装' : '安装 APK'}
          </button>
          <button
            title="安装选项"
            aria-label="安装选项"
            aria-pressed={customInstall}
            disabled={s.busy || s.reading || !user}
            onClick={() => showInstall(true)}
          >
            <SlidersHorizontal size={14} />
          </button>
        </div>
        <span className="spacer" />
        <button title="放大图标" disabled={!canZoom || size >= 256} onClick={() => zoom(1)}>
          <ZoomIn size={16} />
        </button>
        <button title="缩小图标" disabled={!canZoom || size <= 32} onClick={() => zoom(-1)}>
          <ZoomOut size={16} />
        </button>
        <button title="列表视图" aria-pressed={!grid} onClick={() => setGrid(false)}>
          <List size={16} />
        </button>
        <button title="图标视图" aria-pressed={grid} onClick={() => setGrid(true)}>
          <LayoutGrid size={16} />
        </button>
      </div>

      {unknown > 0 && (
        <div className="adb-bar" role="alert">
          {unknown} 个应用的速冻状态未知，暂不可启用。请刷新重试。
        </div>
      )}
      <div className="device-apps">
        <div
          ref={container}
          className={'device-list' + (drop ? ' drop' : '')}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
              menu(e, selected)
              return
            }
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && selected.length) {
              e.preventDefault()
              copyNames(selected)
            }
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            if (!s.reading && !s.busy && user) setDrop(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(false)
          }}
          onDrop={(e) => {
            e.preventDefault()
            setDrop(false)
            void s.install(options, Array.from(e.dataTransfer.files))
          }}
        >
          {grid ? <PackageIcons {...view} itemSize={size} /> : <PackageList {...view} />}
          {(drop || !list.length) && (
            <div className="device-placeholder">
              {drop
                ? options.split
                  ? '松开以合并安装拆分 APK'
                  : '松开以安装 APK 或 APKS'
                : s.reading
                  ? '正在读取应用信息…'
                  : s.error || (!includeSystem ? '未找到应用，可勾选「系统应用」查看全部' : '未找到应用')}
            </div>
          )}
        </div>
      </div>
      {s.active &&
        popup &&
        createPortal(
          <Menu popup={popup} close={() => setPopup(undefined)} />,
          document.querySelector('.shell')!
        )}
      <Status state={multiple ? { ...s, message: '' } : s} busyText={s.progress}>
        {user && '用户 ' + user + '　'}
        {list.length} 个应用　
        {multiple ? '已选中 ' + chosen.length + ' 个应用' : app && app.id + ' · ' + packageStatus(app)}
        {multiple && s.message && '　' + s.message}
      </Status>
      {s.active && user && tool && <AppToolDialog {...tool} user={user} close={() => openTool(undefined)} />}
      {s.active && user && installOpen && (
        <InstallDialog
          initial={options}
          save={(value) => {
            setOptions(value)
            showInstall(false)
          }}
          close={() => showInstall(false)}
        />
      )}
      {s.active && info && user && <PackageDialog key={info.id} info={info} close={() => show(undefined)} />}
    </>
  )
}
