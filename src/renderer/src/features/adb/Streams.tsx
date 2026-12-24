import { useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { List, Plus, X } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebglAddon } from '@xterm/addon-webgl'
import Palette from 'luna-command-palette/react'
import 'luna-command-palette/css'
import '@xterm/xterm/css/xterm.css'
import { bridge, Target, useAdbTheme, reason } from './common'
import { Menu, type Popup } from '../../components/widgets'
import { palettes } from '../../palettes'
import { useApp } from '../../store'

const shortcuts = [
  ['内存信息', 'dumpsys meminfo'],
  ['电池信息', 'dumpsys battery'],
  ['系统属性', 'getprop'],
  ['进程监控', 'top'],
  ['应用列表', 'pm list packages'],
  ['重启设备', 'reboot'],
  ['重启至 Recovery', 'reboot recovery'],
  ['重启至 Bootloader', 'reboot bootloader'],
  ['启动 Shizuku', 'sh /sdcard/Android/data/moe.shizuku.privileged.api/start.sh'],
  [
    '授权 GKD',
    'pm grant li.songe.gkd android.permission.WRITE_SECURE_SETTINGS; appops set li.songe.gkd ACCESS_RESTRICTED_SETTINGS allow'
  ]
]

export function Shell() {
  const visible = useApp((s) => s.routes[s.cursor] === 'adb')
  const [tabs, set] = useState([1])
  const [tab, choose] = useState(1)
  const next = useRef(2)
  const [palette, show] = useState(false)
  const { active } = useContext(Target)
  useEffect(() => {
    if (!active) show(false)
  }, [active])
  function add() {
    const id = next.current++
    set([...tabs, id])
    choose(id)
  }
  function close(id: number) {
    const rest = tabs.filter((t) => t !== id)
    set(rest)
    if (id === tab) choose(rest[Math.min(rest.length - 1, tabs.indexOf(id))] || 0)
  }
  return (
    <div className="device-panel device-shell">
      <div className="device-toolbar">
        <div className="shell-tabs">
          {tabs.map((id) => (
            <div key={id} className={tab === id ? 'active' : ''}>
              <button aria-pressed={tab === id} onClick={() => choose(id)}>
                终端 {id}
              </button>
              <button title={'关闭终端 ' + id} onClick={() => close(id)}>
                <X />
              </button>
            </div>
          ))}
        </div>
        <button title="新建终端" disabled={tabs.length >= 6} onClick={add}>
          <Plus />
        </button>
        <span className="spacer" />
        <button
          aria-label="快捷命令"
          title="快捷命令（填入后按回车执行）"
          disabled={!tab}
          onClick={() => show(true)}
        >
          <List />
        </button>
      </div>
      {!tabs.length && (
        <div className="adb-empty">
          <button onClick={add}>
            <Plus size={15} /> 新建终端
          </button>
        </div>
      )}
      {visible &&
        tabs.map((id) => (
          <Console key={id} selected={id === tab} palette={palette && active && id === tab} show={show} />
        ))}
    </div>
  )
}

function Console({
  selected,
  palette,
  show
}: {
  selected: boolean
  palette: boolean
  show: (open: boolean) => void
}) {
  const { active, serial } = useContext(Target)
  const theme = useAdbTheme()
  const accent = useApp((s) => palettes[s.prefs.palette][theme])
  const [started, start] = useState(false)
  const [ended, end] = useState(false)
  const [revision, restart] = useState(0)
  const [popup, menu] = useState<Popup>()
  const [error, fail] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => fail(''), 3000)
    return () => clearTimeout(timer)
  }, [error])
  function clipboardError(e: unknown) {
    fail(reason(e))
  }
  const term = useRef<Terminal | null>(null)
  useEffect(() => {
    if (active && selected) start(true)
    else menu(undefined)
  }, [active, selected])
  useEffect(() => {
    if (!started) return
    end(false)
    const view = ref.current!
    const id = crypto.randomUUID()
    const terminal = new Terminal({
      allowProposedApi: true,
      fontSize: 14,
      fontFamily: 'SFMono-Regular, Menlo, Consolas, monospace',
      cursorBlink: true,
      scrollback: 8000
    })
    term.current = terminal
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.loadAddon(new Unicode11Addon())
    terminal.unicode.activeVersion = '11'
    terminal.open(view)
    try {
      const gpu = new WebglAddon()
      gpu.onContextLoss(() => gpu.dispose())
      terminal.loadAddon(gpu)
    } catch {
      // xterm's DOM renderer remains available without GPU acceleration.
    }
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
    terminal.onResize(({ cols, rows }) => bridge.resize(id, cols, rows))
    const observer = new ResizeObserver(() => {
      if (view.clientWidth && view.clientHeight) fit.fit()
    })
    observer.observe(view)
    fit.fit()
    bridge.resize(id, terminal.cols, terminal.rows)
    terminal.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      const key = e.key.toLowerCase()
      if ((e.metaKey || (e.ctrlKey && e.shiftKey)) && key === 'c' && terminal.hasSelection()) {
        void window.desktop.copyText(terminal.getSelection()).catch(clipboardError)
        return false
      }
      if ((e.metaKey || e.ctrlKey) && key === 'p') {
        e.preventDefault()
        show(true)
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
  }, [serial, revision, started, show])
  useEffect(() => {
    const t = term.current
    if (!t) return
    const dark = theme === 'dark'
    const foreground = dark ? '#eeeeee' : '#24272b'
    t.options.theme = {
      background: dark ? '#2b2d30' : '#f7f8fa',
      foreground,
      cursor: foreground,
      selectionForeground: dark ? '#161a22' : '#fff',
      selectionBackground: accent
    }
  }, [theme, accent, revision, started])
  useEffect(() => {
    if (selected && active && !palette && !popup) term.current?.focus()
  }, [selected, active, started, revision, palette, popup])
  function context(e: React.MouseEvent) {
    e.preventDefault()
    const t = term.current
    if (!t) return
    menu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          title: '复制',
          disabled: !t.hasSelection(),
          run: () => window.desktop.copyText(t.getSelection()).catch(clipboardError)
        },
        {
          title: '粘贴',
          disabled: ended,
          run: () =>
            window.desktop
              .pasteText()
              .then((text) => t.paste(text))
              .catch(clipboardError)
        },
        { title: '全选', run: () => t.selectAll() },
        null,
        { title: '重置', run: () => restart((n) => n + 1) },
        { title: '清屏', run: () => t.clear() },
        { title: '快捷命令', disabled: ended, run: () => show(true) }
      ]
    })
  }
  return (
    <div hidden={!selected} className="adb-console">
      <div className="adb-xterm" ref={ref} onContextMenu={context} />
      {ended && (
        <button className="shell-reconnect" onClick={() => restart((n) => n + 1)}>
          重新连接
        </button>
      )}
      {popup &&
        createPortal(<Menu popup={popup} close={() => menu(undefined)} />, document.querySelector('.shell')!)}
      {error && (
        <span role="alert" className="device-message error">
          {error}
        </span>
      )}
      {createPortal(
        <Palette
          visible={palette && !ended}
          placeholder="输入命令"
          shortcut=""
          theme={theme}
          onClose={() => show(false)}
          commands={shortcuts.map(([title, command]) => ({
            title: title + ' (' + command + ')',
            // A remote shell can already have an unfinished line. Never submit it implicitly.
            handler: () => term.current?.paste(command)
          }))}
        />,
        document.querySelector('.shell')!
      )}
    </div>
  )
}
