import { StorageSettings } from './components/StorageSettings'
import { AppUpdates, UpdateSettings } from './components/AppUpdates'
import { toggleSession } from './features/json-ui/session'
import './styles/widgets.scss'
import './styles/dialog.scss'
import { FlatDialog, Notice, alertUser } from './components/FlatDialog'
import { Suspense, useEffect, useState, useRef } from 'react'
import { ConfigProvider, Segmented, Spin, Switch, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Keyboard,
  LayoutGrid,
  List,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
  X,
  Boxes
} from 'lucide-react'
import { groups, tools, lookup, filterTools, type Tool } from './catalog'
import { useApp } from './store'
import { ToolNavigation } from './components/ToolNavigation'
import { Artwork } from './components/Artwork'
import logo from './assets/hitools.png'
import { paletteIds, type Theme } from '../../shared/settings'
import { paletteProps, palettes } from './palettes'

const mac = window.desktop.platform === 'darwin'
const mod = mac ? '⌘' : 'Ctrl'
const keys = [
  ['搜索工具', 'K'],
  ['展开或收起侧栏', 'B'],
  ['打开设置', ','],
  ['快捷键', '/'],
  ['代码格式化、开始对比或发送请求', 'Enter']
]
const media = window.matchMedia('(prefers-color-scheme: dark)')

function Cards({ items, title }: { items: Tool[]; title: string }) {
  const { prefs, go } = useApp()
  if (!items.length) return null
  return (
    <section className="section">
      <h2>
        {title}
        <small>{items.length}</small>
      </h2>
      <div className={'cards ' + prefs.layout}>
        {items.map((tool) => (
          <button key={tool.id} className="card" onClick={() => go(tool.id)}>
            <span className={'tile ' + tool.accent}>
              <tool.icon size={23} />
            </span>
            <span className="labels">
              <b>{tool.title}</b>
              <span>{tool.summary}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

function RecentTools() {
  const { prefs, go, update } = useApp()
  const recent = prefs.recent
    .map(lookup)
    .filter((tool) => tool !== undefined)
    .slice(0, 6)
  if (!recent.length) return null
  return (
    <section className="section" aria-labelledby="recent-title">
      <div className="recent-header">
        <h2 id="recent-title">最近使用</h2>
        <button className="link" onClick={() => update({ recent: [] })}>
          清空记录
        </button>
      </div>
      <div className="recent-tools">
        {recent.map((tool) => (
          <button key={tool.id} onClick={() => go(tool.id)}>
            <span className={'tile ' + tool.accent}>
              <tool.icon size={16} />
            </span>
            {tool.title}
          </button>
        ))}
      </div>
    </section>
  )
}

function Overview() {
  const { prefs, search, query, go, update } = useApp()
  const items = filterTools(tools, query)
  const searching = !!query.trim()
  return (
    <>
      <header className="hero">
        <Artwork />
        <h1>开发者工具箱</h1>
        <label className="search">
          <Search size={18} />
          <input
            id="search"
            type="text"
            autoComplete="off"
            value={query}
            aria-label="搜索工具"
            placeholder="搜索工具名称或关键词"
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              const first = items[0]
              if (e.key === 'Enter' && first) go(first.id)
              if (e.key === 'Escape') {
                if (query) search('')
                else e.currentTarget.blur()
              }
            }}
          />
          {query ? (
            <button className="icon" aria-label="清空搜索" onClick={() => search('')}>
              <X size={16} />
            </button>
          ) : (
            <kbd>{mod} K</kbd>
          )}
        </label>
      </header>
      {!searching && prefs.trackRecent && <RecentTools />}
      <div className="catalog">
        <div className="views">
          <div className="segment">
            {(['grid', 'list'] as const).map((layout, i) => (
              <button
                key={layout}
                title={i ? '列表视图' : '网格视图'}
                aria-label={i ? '列表视图' : '网格视图'}
                aria-pressed={prefs.layout === layout}
                onClick={() => update({ layout })}
              >
                {i ? <List size={17} /> : <LayoutGrid size={16} />}
              </button>
            ))}
          </div>
        </div>
        <Cards items={items} title={searching ? '搜索结果' : '可用工具'} />
        {!items.length && (
          <div className="empty">
            <Boxes size={36} strokeWidth={1.4} />
            <h3>没有匹配的工具</h3>
            <button className="link" onClick={() => search('')}>
              清空搜索
            </button>
          </div>
        )}
      </div>
    </>
  )
}

function Dialogs() {
  const { dialog, show, update, prefs, restoreJson } = useApp()
  const settings = dialog === 'settings'
  if (!dialog) return null
  return (
    <FlatDialog width={440} onCancel={() => show(null)} title={settings ? '设置' : '键盘快捷键'}>
      {settings ? (
        <>
          <div className="option">
            外观
            <Segmented<Theme>
              value={prefs.theme}
              options={[
                { value: 'system', label: '跟随系统' },
                { value: 'light', label: '浅色' },
                { value: 'dark', label: '深色' }
              ]}
              onChange={(theme) => update({ theme })}
            />
          </div>
          <div className="option">
            主题配色
            <div className="palette-picker" role="radiogroup" aria-label="主题配色">
              {paletteIds.map((id) => {
                const { label, light, dark } = palettes[id]
                return (
                  <label key={id}>
                    <input
                      type="radio"
                      name="palette"
                      checked={prefs.palette === id}
                      onChange={() => update({ palette: id })}
                    />
                    <span style={{ backgroundColor: `light-dark(${light}, ${dark})` }}>
                      {prefs.palette === id && <Check size={15} aria-hidden />}
                    </span>
                    {label}
                  </label>
                )
              })}
            </div>
          </div>
          <div className="option">
            <span>
              记录最近使用的工具<small>只保存工具名称，关闭后清空记录</small>
            </span>
            <Switch
              aria-label="记录最近使用的工具"
              checked={prefs.trackRecent}
              onChange={(trackRecent) => update({ trackRecent })}
            />
          </div>
          <div className="option">
            <span>
              启动时恢复上次会话<small>JSON 标签内容以明文保存在本机，关闭后删除</small>
            </span>
            <Switch
              aria-label="启动时恢复上次会话"
              checked={restoreJson}
              onChange={(enabled) => {
                try {
                  toggleSession(enabled)
                } catch (error) {
                  alertUser(enabled ? '无法保存会话' : '无法删除已保存的会话', String(error))
                }
              }}
            />
          </div>
          <StorageSettings />
          <UpdateSettings />
        </>
      ) : (
        keys.map(([title, key]) => (
          <div className="option" key={key}>
            {title}
            <kbd>
              {mod} {key}
            </kbd>
          </div>
        ))
      )}
    </FlatDialog>
  )
}

export default function App() {
  const { routes, cursor, go, move, show, prefs, update, failed } = useApp()
  const [systemDark, setDark] = useState(media.matches)
  const dark = prefs.theme === 'system' ? systemDark : prefs.theme === 'dark'
  const palette = palettes[prefs.palette]
  const route = routes[cursor]
  const current = lookup(route)
  const visited = useRef(new Set<string>())
  if (current) visited.current.add(current.id)
  const category = groups.find((group) => group.id === current?.group)
  const content = useRef<HTMLElement>(null)
  useEffect(() => {
    if (useApp.getState().sessionError) alertUser('无法恢复上次会话', '已保留原会话。')
  }, [])
  useEffect(() => {
    content.current?.scrollTo(0, 0)
  }, [route])
  useEffect(
    () =>
      window.desktop.onCommand((command) => {
        if (command.startsWith('tool:') && lookup(command.slice(5))) go(command.slice(5))
        if (
          route !== 'json' &&
          route !== 'markdown' &&
          (command === 'new' ||
            (command === 'open' &&
              !['hash', 'text', 'format', 'diff', 'apk', 'exif', 'compress', 'qr'].includes(route)))
        ) {
          go('json')
          useApp.setState({ pendingJson: command })
        }
      }),
    [go, route]
  )
  useEffect(() => {
    const sync = () => setDark(media.matches)
    media.addEventListener('change', sync)
    const off = window.desktop.onSettings(() => show('settings'))
    const keydown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open],.flat-overlay') || useApp.getState().dialog) return
      if (!(mac ? event.metaKey : event.ctrlKey) || event.isComposing) return
      const key = event.key.toLowerCase()
      if (
        route === 'markdown' &&
        ['b', 'k', '/'].includes(key) &&
        (event.target as HTMLElement)?.closest('.vditor')
      )
        return
      if (!['k', 'b', ',', '/'].includes(key)) return
      event.preventDefault()
      if (key === 'k') {
        show(null)
        go('home')
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#search')?.select())
      }
      if (key === 'b') update({ compact: !useApp.getState().prefs.compact })
      if (key === ',') show('settings')
      if (key === '/') show('keys')
    }
    window.addEventListener('keydown', keydown)
    return () => {
      off()
      window.removeEventListener('keydown', keydown)
      media.removeEventListener('change', sync)
    }
  }, [go, show, update, route])
  const compact = prefs.compact
  // Keep the button inside the drag region it excludes from native hit testing.
  const toggleInBar = mac && compact
  const sidebarToggle = (
    <button
      className="icon"
      title={compact ? '展开侧栏' : '收起侧栏'}
      aria-expanded={!compact}
      onClick={() => update({ compact: !compact })}
    >
      {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
    </button>
  )
  return (
    <ConfigProvider
      button={{ autoInsertSpace: false }}
      locale={zhCN}
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        components:
          dark && prefs.palette !== 'blue'
            ? {
                Switch: {
                  colorPrimary: palette.dark,
                  colorPrimaryHover: 'var(--accent-link)',
                  handleBg: '#161a22',
                  colorTextQuaternary: '#898e96'
                }
              }
            : undefined,
        token: {
          colorPrimary: prefs.palette === 'blue' ? '#386df6' : palette.light,
          borderRadius: 8,
          fontFamily: 'inherit'
        }
      }}
    >
      <div
        className={'shell ' + (compact ? 'compact ' : '') + (mac ? 'mac' : '')}
        {...paletteProps(prefs.palette, dark ? 'dark' : 'light')}
      >
        <aside>
          {!toggleInBar && <div className="chrome">{sidebarToggle}</div>}
          <button
            className="brand"
            title="返回首页"
            aria-label="HiTools 返回首页"
            aria-current={route === 'home' ? 'page' : undefined}
            onClick={() => go('home')}
          >
            <img src={logo} alt="" />
            <strong>HiTools</strong>
          </button>
          <ToolNavigation route={route} />
          <footer>
            <AppUpdates />
            <button className="nav" title="设置" onClick={() => show('settings')}>
              <Settings />
              <span>设置</span>
              <kbd>{mod} ,</kbd>
            </button>
          </footer>
        </aside>
        <div className="workspace">
          <div className="bar chrome">
            {toggleInBar && sidebarToggle}
            <button className="icon" title="后退" disabled={!cursor} onClick={() => move(-1)}>
              <ChevronLeft />
            </button>
            <button
              className="icon"
              title="前进"
              disabled={cursor === routes.length - 1}
              onClick={() => move(1)}
            >
              <ChevronRight />
            </button>
            <span className="crumb">
              {category?.title ?? '首页'}
              {current && (
                <>
                  <ChevronRight size={14} />
                  {current.title}
                </>
              )}
            </span>
            <button className="icon" title="键盘快捷键" onClick={() => show('keys')}>
              <Keyboard />
            </button>
            <button
              className="icon"
              title={dark ? '切换到浅色' : '切换到深色'}
              onClick={() => update({ theme: dark ? 'light' : 'dark' })}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
          </div>
          {failed && <div role="alert">设置无法保存，重新启动后可能丢失。</div>}
          <main ref={content} className={current ? 'workspace-page' : ''}>
            {!current && <Overview />}
            {tools
              .filter((tool) => visited.current.has(tool.id))
              .map((tool) => {
                const View = tool.view
                return (
                  <div className="page-host" data-tool={tool.id} key={tool.id} hidden={route !== tool.id}>
                    <Suspense fallback={<Spin />}>
                      <View />
                    </Suspense>
                  </div>
                )
              })}
          </main>
        </div>
        <Dialogs />
        <Notice />
      </div>
    </ConfigProvider>
  )
}
