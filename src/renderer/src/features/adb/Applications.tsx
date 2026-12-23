import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../../store'
import {
  PackageSearch,
  Download,
  Play,
  Square,
  PackagePlus,
  LayoutGrid,
  List,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type { Package, PackageAction } from '../../../../shared/adb'
import { Menu, type Popup, type Action } from '../../components/widgets'
import { Target, Filter, matches, Refresh, Status } from './common'
import { PackageDialog, PackageIcons, PackageList, packageStatus } from './PackageViews'
import { usePackages } from './usePackages'

type AppAction = (NonNullable<Action> & { icon?: ReactNode }) | null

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
  const { link } = useContext(Target)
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
    setPopup(undefined)
    setDrop(false)
  }, [user, grid, s.active])
  useLayoutEffect(() => {
    if (!link?.row.pkg) return
    if (s.data && !s.reading && !s.busy && !s.data.rows.some((item) => item.id === link.row.pkg)) s.refresh()
    setFocus(link)
    setQuery(link.row.pkg)
    select([])
  }, [link])
  const list = useMemo(
    () =>
      (s.data?.rows || []).filter((app) =>
        focus
          ? focus.user === user && app.id === focus.row.pkg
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
  const chosen = useMemo(() => {
    const ids = new Set(selected)
    return list.filter((item) => ids.has(item.id))
  }, [selected, list])
  const multiple = chosen.length > 1
  const app = chosen.length === 1 ? chosen[0] : undefined
  const unknown = list.filter((item) => item.frozen === null).length
  function copyNames(ids: string[]) {
    void window.desktop.copyText(ids.join('\n'))
  }
  const canZoom = grid && list.length > 0
  function analyze(item?: Package) {
    if (!item || !user || s.sessionId === undefined || s.reading || s.busy || !s.active) return
    useApp.setState({ pendingApk: { serial: s.serial, sessionId: s.sessionId, user, pkg: item.id } })
    useApp.getState().go('apk')
  }
  function actions(targets: Package[]): AppAction[] {
    const item = targets.length === 1 ? targets[0] : undefined
    const disabled = s.busy || !targets.length || s.reading
    const hasEnabled = targets.some((target) => target.enabled)
    const hasDisabled = targets.some((target) => !target.enabled && target.frozen === false)
    function act(action: PackageAction) {
      if (item) void s.operate(action, item)
      else if (targets.length > 1)
        void s.batch(
          action,
          targets.map((target) => target.id)
        )
    }
    const items: AppAction[] = [
      { title: '应用信息', disabled: s.busy || !item, run: () => show(item?.id) },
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
    ]
    if (hasEnabled || !targets.length) items.push({ title: '禁用', disabled, run: () => act('disable') })
    if (hasDisabled) items.push({ title: '启用', disabled, run: () => act('enable') })
    items.push(
      { title: '清除数据', disabled, run: () => act('clear') },
      null,
      {
        title: '分析应用',
        icon: <PackageSearch size={14} />,
        tip: '读取主包和全部分包，前往 APK 分析',
        disabled: disabled || !item,
        run: () => analyze(item)
      },
      {
        title: '导出 APK',
        icon: <Download size={14} />,
        tip: '单包导出为 APK，拆分应用导出为 APKS',
        disabled,
        run: () => act('exportApk')
      },
      null,
      { title: '卸载', disabled, run: () => act('uninstall') }
    )
    return items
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
  function menu(e: MouseEvent, ids: string[]) {
    e.preventDefault()
    if (!s.active || s.busy || s.reading) return
    const items: Action[] = []
    if (ids.length > 1) {
      items.push({ title: '复制选中包名（' + ids.length + '）', run: () => copyNames(ids) })
    } else {
      const item = list.find((a) => a.id === ids[0])
      if (item) items.push(...actions([item]))
    }
    if (items.length) setPopup({ x: e.clientX, y: e.clientY, items })
  }
  const view = {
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
        <button disabled={s.busy || s.reading || !user} onClick={() => s.install()}>
          <PackagePlus size={15} />
          安装 APK
        </button>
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
      <div className="adb-bar">
        {actions(chosen).map(
          (action) =>
            action && (
              <button key={action.title} disabled={action.disabled} onClick={action.run} title={action.tip}>
                {action.icon}
                {action.title}
              </button>
            )
        )}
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
            void s.install(Array.from(e.dataTransfer.files))
          }}
        >
          {grid ? <PackageIcons {...view} itemSize={size} /> : <PackageList {...view} />}
          {(drop || !list.length) && (
            <div className="device-placeholder">
              {drop
                ? '松开以安装 APK'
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
      {s.active && info && user && <PackageDialog key={info.id} info={info} close={() => show(undefined)} />}
    </>
  )
}
