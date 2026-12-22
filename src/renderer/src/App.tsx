import { toggleSession } from './features/json-ui/session'
import './styles/widgets.scss'
import './styles/dialog.scss'
import { FlatDialog, Notice, alertUser } from './components/FlatDialog'
import { Suspense, useEffect, useState, useRef } from 'react'
import { ConfigProvider, Segmented, Spin, Switch, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import {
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
  Star,
  Sun,
  X,
  Boxes
} from 'lucide-react'
import { groups, tools, lookup, filterTools, type Tool } from './catalog'
import { useApp, toggleFavorite } from './store'
import { ToolNavigation, pages } from './components/ToolNavigation'
import { Artwork } from './components/Artwork'
import logo from './assets/hitools.png'
import type { Theme } from '../../shared/settings'

const mac = window.desktop.platform === 'darwin'
const mod = mac ? '⌘' : 'Ctrl'
const keys = [
  ['搜索工具', 'K'],
  ['展开或收起侧栏', 'B'],
  ['打开设置', ','],
  ['快捷键', '/'],
  ['代码格式化或开始对比', 'Enter']
]
const media = window.matchMedia('(prefers-color-scheme: dark)')

function Favorite({ tool }: { tool: Tool }) {
  const active = useApp((state) => state.prefs.favorites.includes(tool.id))
  const label = (active ? '取消收藏' : '收藏') + tool.title
  return (
    <button
      title={label}
      aria-label={label}
      aria-pressed={active}
      className="star icon"
      onClick={() => toggleFavorite(tool.id)}
    >
      <Star size={16} fill={active ? 'currentColor' : 'none'} />
    </button>
  )
}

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
          <article key={tool.id} className={'card ' + (tool.view ? '' : 'planned')}>
            <button className="entry" onClick={() => go(tool.id)}>
              <span className={'tile ' + tool.accent}>
                <tool.icon size={23} />
              </span>
              <span className="labels">
                <b>{tool.title}</b>
                <span>{tool.summary}</span>
              </span>
            </button>
            {tool.view && <Favorite tool={tool} />}
          </article>
        ))}
      </div>
    </section>
  )
}

function Overview({ route }: { route: string }) {
  const { prefs, search, query, go, update, show } = useApp()
  const ids = route === 'favorites' ? prefs.favorites : route === 'recent' ? prefs.recent : null
  const scope = ids ? ids.map(lookup).filter((t): t is Tool => !!t?.view) : tools
  const items = filterTools(scope, query)
  const active = items.filter((tool) => tool.view)
  const pending = items.filter((tool) => !tool.view)
  const planned = pending.find((tool) => tool.planned)
  const home = route === 'home'
  const recent = route === 'recent'
  const title = [...pages, ...groups].find((page) => page.id === route)!.title
  return (
    <>
      <header className={'hero' + (home ? '' : ' small')}>
        {home && <Artwork />}
        <h1>{home ? '开发者工具箱' : title}</h1>
        <label className="search">
          <Search size={18} />
          <input
            id="search"
            type="text"
            autoComplete="off"
            value={query}
            aria-label="搜索工具"
            placeholder={home ? '搜索工具名称或关键词' : '在' + title + '中搜索'}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              const first = active[0] ?? planned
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
      <div className="catalog">
        <div className="views">
          {recent && scope.length > 0 && (
            <button className="link" onClick={() => update({ recent: [] })}>
              清空记录
            </button>
          )}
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
        <Cards
          items={active}
          title={query ? '搜索结果' : recent ? '使用记录' : route === 'favorites' ? '已收藏' : '可用工具'}
        />
        <Cards
          items={pending}
          title={planned ? (pending.every((tool) => tool.planned) ? '待开发' : '待开发与待迁移') : '待迁移'}
        />
        {!items.length && (
          <div className="empty">
            <Boxes size={36} strokeWidth={1.4} />
            <h3>
              {query
                ? '没有匹配的工具'
                : !recent
                  ? '还没有收藏的工具'
                  : prefs.trackRecent
                    ? '还没有使用记录'
                    : '最近使用已关闭'}
            </h3>
            {query ? (
              <button className="link" onClick={() => search('')}>
                清空搜索
              </button>
            ) : recent && !prefs.trackRecent ? (
              <button className="link" onClick={() => show('settings')}>
                打开设置
              </button>
            ) : (
              <button className="link" onClick={() => go('home')}>
                浏览全部工具
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}

function Dialogs() {
  const { dialog, show, update, prefs, version, restoreJson } = useApp()
  if (dialog && typeof dialog === 'object') {
    return (
      <FlatDialog title={dialog.title} onCancel={() => show(null)}>
        <p>{dialog.summary}。此功能尚未迁移到 Electron 版。</p>
      </FlatDialog>
    )
  }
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
          <div className="option">
            <span>
              HiTools Electron<small>版本 {version}</small>
            </span>
            <img width={42} src={logo} alt="" />
          </div>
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
  const route = routes[cursor]
  const current = lookup(route)
  const visited = useRef(new Set<string>())
  if (current?.view) visited.current.add(current.id)
  const category = [...pages, ...groups].find((page) => page.id === (current?.group ?? route))!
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
        if (['tool:format', 'tool:diff', 'tool:qr', 'tool:password'].includes(command)) go(command.slice(5))
        if (
          route !== 'json' &&
          (command === 'new' ||
            (command === 'open' && !['hash', 'text', 'format', 'diff', 'apk'].includes(route)))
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
  }, [go, show, update])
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
        token: { colorPrimary: '#386df6', borderRadius: 8, fontFamily: 'inherit' }
      }}
    >
      <div
        className={'shell ' + (compact ? 'compact ' : '') + (mac ? 'mac' : '')}
        data-theme={dark ? 'dark' : 'light'}
      >
        <aside>
          {!toggleInBar && <div className="chrome">{sidebarToggle}</div>}
          <button className="brand" title="HiTools" onClick={() => go('home')}>
            <img src={logo} alt="" />
            <strong>HiTools</strong>
          </button>
          <ToolNavigation route={route} />
          <footer>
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
              {category.title}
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
            {current?.view && <Favorite tool={current} />}
          </div>
          {failed && <div role="alert">设置无法保存，重新启动后可能丢失。</div>}
          <main ref={content} className={current ? 'workspace-page' : ''}>
            {!current && <Overview route={route} />}
            {current?.planned && (
              <section className="planned-workspace" aria-label={current.title}>
                <h1>
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    aria-hidden
                  >
                    <path d="M6 5 1 10 6 15M14 5 19 10 14 15M12 3 8 17" />
                  </svg>
                  {current.title}
                </h1>
                <p>{current.summary}</p>
              </section>
            )}
            {tools
              .filter((tool) => visited.current.has(tool.id))
              .map((tool) => {
                const View = tool.view!
                return (
                  <div className="page-host" key={tool.id} hidden={route !== tool.id}>
                    <Suspense fallback={<Spin />}>
                      {tool.id !== 'uuid' ? (
                        <View />
                      ) : (
                        <div className="tool">
                          <h1>
                            <span className={'tile ' + tool.accent}>
                              <tool.icon />
                            </span>
                            {tool.title}
                          </h1>
                          <View />
                        </div>
                      )}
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
