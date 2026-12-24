import { copyText } from './json-ui/clipboard'
import type { JsonFile } from '../../../shared/settings'
import { readSession, bindSession } from './json-ui/session'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FlatDialog, alertUser } from '../components/FlatDialog'
import { Plus, X } from 'lucide-react'
import { isolateHistory } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { useDormant } from './useDormant'
import { useApp } from '../store'
import type { JsonNode, Operation } from './formatJson'
import { createEditor, jsonEditorState } from './json-ui/editor'
import { replaceEndings, sourceText } from './json-ui/lineEndings'
import { Preview, usePreviewSearch, type PreviewHandle } from './json-ui/Preview'
import { Menu, Split, Toolbar, type Popup } from '../components/widgets'
import './json-ui/json.scss'

const emptyText = () => ''
let nextId = 1
function makeTab(name = '', text = '', created = new Date()) {
  return {
    id: nextId++,
    name,
    created,
    readText: () => text,
    revision: text ? 1 : 0,
    saved: 0,
    busy: false,
    opening: undefined as JsonFile | undefined
  }
}
type Tab = ReturnType<typeof makeTab>
const time = (d: Date) => d.toTimeString().slice(0, 8)
const day = (d: Date) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((v) => String(v).padStart(2, '0')).join('-')
function title(tab: Tab) {
  if (tab.name) return tab.name
  const today = new Date()
  if (day(tab.created) === day(today)) return time(tab.created)
  today.setDate(today.getDate() - 1)
  return (
    (day(tab.created) === day(today) ? '昨天' : day(tab.created).slice(5)) +
    ' ' +
    time(tab.created).slice(0, 5)
  )
}
async function save(tab: Tab, asJson = false) {
  if (tab.opening) return alertUser('保存文件', '文件正在打开，请等内容加载完成后再保存。')
  const base = tab.name.trim()
  const suggested = (
    base && base !== '.' && base !== '..'
      ? base
      : day(tab.created) + '_' + time(tab.created).replaceAll(':', '-')
  ).replace(/[\\/:*?"<>|]/g, '_')
  const name = asJson ? (/\.json$/i.test(suggested) ? suggested : suggested + '.json') : ''
  try {
    const snapshot = tab.revision
    if ((await window.desktop.saveText(tab.readText(), name)) && tab.revision === snapshot)
      tab.saved = snapshot
  } catch (error) {
    alertUser('保存文件失败', String(error))
  }
}

function Document({ tab, active, show }: { tab: Tab; active: boolean; show: (p: Popup) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const job = useRef<Worker | null>(null)
  const writing = useRef(false)
  const [busy, setBusy] = useState(false)
  const [layout, setLayout] = useState<'initial' | 'vertical' | 'horizontal'>('initial')
  const vertical = layout === 'vertical'
  const dormant = useDormant(active, !active && !tab.opening)
  const search = usePreviewSearch()
  const preview = useRef<PreviewHandle | null>(null)
  const hasTree = useRef(false)
  function setRoot(root: JsonNode | null) {
    hasTree.current = !!root
    preview.current?.setRoot(root)
  }
  const [revision, change] = useState(tab.revision)
  const [error, setError] = useState('')
  function cancel() {
    if (tab.opening) window.desktop.cancelJson(tab.opening.id)
    tab.opening = undefined
    tab.busy = false
    job.current?.terminate()
    job.current = null
    setBusy(false)
  }
  function replace(text: string) {
    const editor = view.current!
    if (tab.readText() === text) return
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: text },
      selection: { anchor: 0 },
      effects: replaceEndings(text),
      annotations: isolateHistory.of('full'),
      scrollIntoView: true
    })
  }
  function run(operation: Operation, fileText?: string) {
    if (fileText === undefined) cancel()
    tab.busy = true
    const worker = new Worker(new URL('./json-ui/parse.worker.ts', import.meta.url), { type: 'module' })
    job.current = worker
    setBusy(true)
    worker.onmessage = ({ data }) => {
      if (worker !== job.current) return
      cancel()
      if (fileText !== undefined) {
        // A loaded file starts a fresh history, even for an invalid or empty document.
        const state = jsonEditorState(data.error ? fileText : data.text, edited)
        view.current!.setState(state)
        view.current!.scrollDOM.scrollTo(0, 0)
        tab.saved = ++tab.revision
        change(tab.revision)
        setRoot(data.root ?? null)
        if (data.error) setError(data.error)
        return
      }
      if (data.error) {
        if (operation !== 'preview') setError(data.error)
        return
      }
      if (operation !== 'preview') {
        writing.current = true
        replace(data.text)
        writing.current = false
      }
      setRoot(data.root)
    }
    worker.onerror = (e) => {
      if (job.current === worker) {
        cancel()
        setError(e.message)
      }
    }
    worker.postMessage({ operation, text: fileText ?? tab.readText() })
  }
  function edited(undo: boolean) {
    const editor = view.current!
    change(++tab.revision)
    if (writing.current) return
    cancel()
    setRoot(null)
    if (undo)
      queueMicrotask(() => {
        if (view.current === editor && !tab.opening) run('preview')
      })
  }
  useLayoutEffect(() => {
    const initial = tab.readText()
    const editor = createEditor(host.current!, initial, edited)
    view.current = editor
    // Materialize line endings only for consumers such as save, session and transform.
    tab.readText = () => sourceText(editor.state)
    hasTree.current = !!initial && !tab.opening

    function measure() {
      if (document.visibilityState === 'visible') editor.requestMeasure()
    }
    document.addEventListener('visibilitychange', measure)
    return () => {
      document.removeEventListener('visibilitychange', measure)
      cancel()
      view.current = null
      // The tab can outlive its React document (history, menus, async saves).
      tab.readText = emptyText
      editor.destroy()
    }
  }, [tab])
  // A dormant preview owns neither the parsed tree nor a search worker.
  useEffect(() => {
    if (!dormant && hasTree.current && !tab.busy) run('preview')
  }, [dormant, tab])
  const request = tab.opening
  useLayoutEffect(() => {
    if (!request) return
    tab.busy = true
    setBusy(true)
    window.desktop
      .readJson(request.id)
      .then((text) => {
        if (tab.opening !== request) return
        if (text === undefined) cancel()
        else run('format', text)
      })
      .catch((error) => {
        if (tab.opening !== request) return
        cancel()
        alertUser('打开文件失败', String(error))
      })
  }, [request])
  useEffect(() => {
    if (!active) return
    view.current?.requestMeasure()
    view.current?.focus()
    return window.desktop.onCommand((cmd) => {
      if (cmd === 'clear') {
        cancel()
        replace('')
      }
      if (cmd === 'format') run('format')
      if (cmd === 'layout') setLayout((v) => (v === 'vertical' ? 'horizontal' : 'vertical'))
      if (cmd === 'save') void save(tab)
      if (cmd === 'find')
        host.current
          ?.closest('.json-document')
          ?.querySelector<HTMLInputElement>('.node-search input')
          ?.select()
    })
  }, [active, tab])
  async function paste() {
    const text = await window.desktop.pasteText()
    const editor = view.current
    if (!editor) return
    if (text) editor.dispatch(editor.state.replaceSelection(text))
    run('format')
  }
  function context(e: React.MouseEvent) {
    e.preventDefault()
    const editor = view.current!
    const { state } = editor
    const range = state.selection.main
    show({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          title: '复制',
          disabled: range.empty,
          run: () => copyText(sourceText(state, range.from, range.to))
        },
        { title: '粘贴', run: paste },
        {
          title: '全选',
          run: () => {
            editor.dispatch({ selection: { anchor: 0, head: state.doc.length } })
            editor.focus()
          }
        },
        {
          title: '清空',
          run: () => {
            cancel()
            replace('')
          }
        }
      ]
    })
  }
  const actions = [
    {
      title: '格式化',
      tip: window.desktop.platform === 'darwin' ? '格式化 (Ctrl+F)' : '格式化 (Ctrl+Shift+F)',
      run: () => run('format')
    },
    { title: '压缩', tip: '将当前 JSON 压缩为单行', run: () => run('compact') },
    { title: '转义', tip: '转义当前 JSON，不添加外层双引号', run: () => run('escape') },
    { title: '反转义', tip: '还原一层转义，保留原始缩进和换行', run: () => run('unescape') },
    {
      title: '清空',
      tip: '清空当前标签 (Ctrl+D)',
      run: () => {
        cancel()
        replace('')
      }
    },
    { title: '粘贴', tip: '粘贴并格式化 JSON', run: paste },
    {
      title: '清除换行符',
      tip: '删除实际换行，保留转义序列',
      run: () => replace(tab.readText().replace(/[\r\n]/g, ''))
    },
    {
      title: '清除反斜杠',
      tip: '删除所有反斜杠，可能改变字符串内容',
      run: () => replace(tab.readText().replace(/\\/g, ''))
    }
  ]
  return (
    <div className="json-document" hidden={!active}>
      <Split
        vertical={vertical}
        ratio={0.45}
        initialOffset={layout === 'initial' ? 408 - 980 * 0.45 : -5 * 0.45}
        min={vertical ? 90 : 190}
        rest={vertical ? 90 : 300}
        first={
          <div className="json-part">
            <Toolbar items={actions} show={show} />
            <div ref={host} className="json-code" onContextMenu={context} />
          </div>
        }
        second={
          dormant ? null : (
            <Preview ref={preview} view={view} search={search} revision={revision} show={show} />
          )
        }
      />
      {busy && (
        <div className="parse-progress">
          {request ? '正在打开 ' + request.name : '正在解析 JSON…'}
          <button onClick={cancel}>取消</button>
        </div>
      )}
      {active && error && (
        <FlatDialog title="无法解析 JSON" alert onCancel={() => setError('')}>
          <div className="flat-description">{error}</div>
        </FlatDialog>
      )}
    </div>
  )
}

// Keep the timer and window listener outside the closure that owns the initial tabs.
function useTabClock(visible: boolean) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!visible) return
    const refresh = () => tick((n) => n + 1)
    const timer = setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [visible])
}

export default function Json() {
  const visible = useApp((state) => state.routes[state.cursor] === 'json')
  const [{ tabs, selected }, updateTabs] = useState(() => {
    const initial = readSession()
    const tabs = initial?.tabs.length
      ? initial.tabs.map((t) => makeTab(t.name, t.text, new Date(t.created)))
      : [makeTab()]
    return { tabs, selected: tabs[initial?.selected ?? 0].id }
  })
  useLayoutEffect(
    () =>
      bindSession(() => ({
        selected: tabs.findIndex((t) => t.id === selected),
        tabs: tabs.map((t) => ({ created: t.created.getTime(), name: t.name, text: t.readText() }))
      })),
    [tabs, selected]
  )
  const liveTabs = useRef(tabs)
  useLayoutEffect(() => {
    liveTabs.current = tabs
    return () => {
      liveTabs.current = []
    }
  }, [tabs])
  const [popup, show] = useState<Popup>()
  const [rename, setRename] = useState<Tab>()
  const input = useRef<HTMLInputElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  useTabClock(visible)
  function add(tab = makeTab()) {
    updateTabs((state) => ({ tabs: [...state.tabs, tab], selected: tab.id }))
  }
  function close(tab: Tab) {
    const fallback = tabs.length === 1 ? makeTab() : null
    updateTabs((state) => {
      const remaining = state.tabs.filter((t) => t !== tab)
      if (!remaining.length && fallback) remaining.push(fallback)
      if (!remaining.length) return state
      const next = remaining[Math.min(state.tabs.indexOf(tab), remaining.length - 1)]
      return { tabs: remaining, selected: state.selected === tab.id ? next.id : state.selected }
    })
  }
  function nameTab(tab: Tab, name: string) {
    if (!name || name !== title(tab)) tab.name = name
    updateTabs((state) => ({ ...state }))
    setRename(undefined)
  }
  function confirmRename() {
    const value = input.current?.value.trim()
    if (rename && value) nameTab(rename, value)
    else setRename(undefined)
  }
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-selected=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected, visible])
  useEffect(() => {
    if (!visible) return
    async function handle(cmd: string) {
      if (cmd === 'new') add()
      if (cmd === 'open') {
        try {
          const file = await window.desktop.chooseJson()
          if (!file) return
          const current = liveTabs.current.find((t) => t.id === selected)
          if (!current) return window.desktop.cancelJson(file.id)
          const draft = current.readText() && current.revision !== current.saved
          const dest = current.name || draft || current.busy || current.opening ? makeTab(file.name) : current
          dest.opening = file
          updateTabs((state) => ({
            tabs: dest === current ? [...state.tabs] : [...state.tabs, dest],
            selected: state.selected === selected ? dest.id : state.selected
          }))
        } catch (error) {
          alertUser('打开文件失败', String(error))
        }
      }
    }
    const pending = useApp.getState().pendingJson
    if (pending && !(pending === 'new' && tabs.length === 1 && !tabs[0].readText() && !tabs[0].name)) {
      void handle(pending)
    }
    if (pending) useApp.setState({ pendingJson: undefined })
    return window.desktop.onCommand(handle)
  }, [visible, tabs, selected])
  return (
    <div className="json-workspace">
      <div className="flat-tabs">
        <button title="新建 JSON 标签 (Ctrl+N)" onClick={() => add()}>
          <Plus size={18} />
        </button>
        <div
          role="tablist"
          ref={strip}
          onWheel={(e) => {
            e.currentTarget.scrollLeft += e.deltaY
          }}
        >
          {tabs.map((t) => (
            <div
              role="tab"
              key={t.id}
              title={day(t.created) + ' ' + time(t.created)}
              aria-selected={selected === t.id}
              onClick={() =>
                updateTabs((state) => (state.tabs.includes(t) ? { ...state, selected: t.id } : state))
              }
              onDoubleClick={() => setRename(t)}
              onContextMenu={(e) => {
                e.preventDefault()
                show({
                  x: e.clientX,
                  y: e.clientY,
                  items: [
                    { title: '重命名…', run: () => setRename(t) },
                    { title: '恢复默认名称', disabled: !t.name, run: () => nameTab(t, '') },
                    null,
                    { title: '另存为 JSON 文件…', run: () => save(t, true) },
                    null,
                    { title: '关闭标签', run: () => close(t) }
                  ]
                })
              }}
            >
              <span>{title(t)}</span>
              <button
                title="关闭标签"
                onClick={(e) => {
                  e.stopPropagation()
                  close(t)
                }}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      </div>
      {tabs.map((tab) => (
        <Document key={tab.id} tab={tab} active={visible && selected === tab.id} show={show} />
      ))}
      {popup && <Menu popup={popup} close={() => show(undefined)} />}
      {rename && (
        <FlatDialog title="请输入新的标签名" onCancel={() => setRename(undefined)} onOk={confirmRename}>
          <input
            className="rename-field"
            ref={input}
            defaultValue={title(rename)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) confirmRename()
            }}
          />
        </FlatDialog>
      )}
    </div>
  )
}
