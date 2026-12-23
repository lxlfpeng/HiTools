import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Camera,
  ChevronDown,
  Download,
  Eye,
  FileText,
  Film,
  FolderOpen,
  FolderCog,
  HardDrive,
  Image,
  LayoutGrid,
  List,
  Music,
  RefreshCw,
  ScanLine,
  type LucideIcon
} from 'lucide-react'
import { FileSelection } from './FileSelection'
import PathBar from 'luna-path-bar/react'
import Split, { LunaSplitPaneItem as Pane } from 'luna-split-pane/react'
import escape from 'licia/escape'
import mime from 'licia/mime'
import 'luna-icon-list/css'
import 'luna-data-grid/css'
import 'luna-file-list/css'
import 'luna-path-bar/css'
import 'luna-split-pane/css'
import type { Entry, AdbResults, Transfer } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { at, Menu, type Popup } from '../../components/widgets'
import { useApp } from '../../store'
import { bridge, bytes, FieldDialog, Filter, reason, Target, matches } from './common'
import { FilePreview } from './FilePreview'
import { FileTransfers, useTransfers } from './FileTransfers'
import './files.scss'

const layoutKey = 'hitools.adb.files.layout'
function layout() {
  let saved
  try {
    saved = JSON.parse(localStorage.getItem(layoutKey) || '{}')
  } catch {}
  const weight = (n: number) => (Number.isFinite(n) && n > 0 && n < 100 ? n : 30)
  return {
    list: saved?.list === true,
    preview: saved?.preview !== false,
    transfers: saved?.transfers === true,
    right: weight(saved?.right),
    bottom: weight(saved?.bottom)
  }
}
function toFile(row: Entry) {
  const ext = row.name.split('.').pop()!.toLowerCase()
  // Luna interpolates names into markup. Keep the original separately for every device operation.
  return {
    name: escape(row.name),
    entry: row,
    directory: row.dir,
    mtime: new Date(row.modified),
    mode: row.mode,
    size: row.dir ? undefined : row.bytes,
    thumbnail: row.thumbnail,
    mime: /^(json|xml|log|md|csv)$/.test(ext) ? 'text/plain' : mime(ext)
  }
}
function SelectionSummary({ rows }: { rows: Entry[] }) {
  const files = rows.filter((row) => !row.dir)
  const folders = rows.length - files.length
  const size = bytes(files.reduce((sum, row) => sum + row.bytes, 0))
  return (
    <div className="device-placeholder">
      <div>
        已选择 {folders ? folders + ' 个文件夹' : ''}
        {folders && files.length ? '、' : ''}
        {files.length ? files.length + ' 个文件，共 ' + size : ''}
        {folders > 0 && files.length > 0 && <div>大小不含文件夹内容</div>}
      </div>
    </div>
  )
}
const root = '/'
function clean(path: string) {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return '/' + parts.join('/')
}

export function Files() {
  const { serial, active, link } = useContext(Target)
  const opened = useRef<typeof link>(undefined)
  const theme = useApp((s) => (s.prefs.theme === 'system' ? 'auto' : s.prefs.theme))
  const [prefs, save] = useState(layout)
  function update(change: Partial<typeof prefs>) {
    save((old) => ({ ...old, ...change }))
  }
  useEffect(() => {
    localStorage.setItem(layoutKey, JSON.stringify(prefs))
  }, [prefs])
  const [history, setHistory] = useState([root])
  const [index, setIndex] = useState(0)
  const path = history[index]
  const [data, setData] = useState<AdbResults['files']>()
  const [selection, select] = useState<Entry[]>([])
  const selected = selection.length === 1 ? selection[0] : undefined
  const [query, filter] = useState('')
  const [dialog, show] = useState<'mkdir' | 'rename' | 'preview'>()
  const [popup, setPopup] = useState<Popup & { quick?: boolean }>()
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, fail] = useState('')
  const [message, notice] = useState('')
  const [dragging, highlight] = useState(false)
  const [editing, edit] = useState(false)
  const [barVersion, resetBar] = useState(0)
  const bar = useRef<HTMLDivElement>(null)
  const generation = useRef(0)
  const transfers = useTransfers(serial)
  const locked = busy || reading || editing || !active || !data
  const full = (file: Entry) => (path === '/' ? '' : path) + '/' + file.name
  const previewKey = JSON.stringify([
    serial,
    path,
    selected?.name,
    selected?.sourceVersion ?? selected?.version
  ])
  const files = useMemo(
    () => data?.rows.filter((file) => matches(file.name, query)).map(toFile) || [],
    [data, query]
  )
  useEffect(() => {
    const input = bar.current?.querySelector('input')
    if (!input) return
    input.setAttribute('aria-label', '设备路径')
    // Luna trims the input before its change event. Android path components may end
    // in spaces, so commit the raw value in the capture phase and keep breadcrumbs native.
    function commit(e: Event) {
      e.stopImmediatePropagation()
      const value = (e.currentTarget as HTMLInputElement).value
      edit(false)
      if (value === path) resetBar((v) => v + 1)
      else void go(value)
    }
    input.addEventListener('blur', commit, true)
    return () => input.removeEventListener('blur', commit, true)
  }, [barVersion, path])
  async function go(next: string, { position, fallback }: { position?: number; fallback?: string } = {}) {
    let target = clean(next)
    const id = ++generation.current
    setReading(true)
    fail('')
    notice('')
    edit(false)
    setPopup(undefined)
    try {
      let listing
      try {
        listing = await bridge.run(serial, 'files', target)
      } catch (error) {
        if (id !== generation.current) return
        if (
          !fallback ||
          !/目录不存在或无权访问|no such file or directory|permission denied/i.test(reason(error))
        )
          throw error
        target = fallback
        listing = await bridge.run(serial, 'files', target)
      }
      if (id !== generation.current) return
      if (position !== undefined) setIndex(position)
      else if (target !== path) {
        setHistory([...history.slice(0, index + 1), target])
        setIndex(index + 1)
      }
      setData(listing)
      select([])
      filter('')
    } catch (e) {
      if (id === generation.current) fail(reason(e))
    } finally {
      if (id === generation.current) {
        setReading(false)
        resetBar((v) => v + 1)
      }
    }
  }
  function quickAccess(trigger: HTMLElement) {
    const folder = (title: string, Icon: LucideIcon, path: string, fallback?: string) => ({
      title,
      icon: <Icon size={15} aria-hidden="true" />,
      tip: fallback ? path + ' 或 ' + fallback : path,
      run: () => go(path, { fallback })
    })
    setPopup({
      quick: true,
      ...at(trigger, [
        folder('内部存储', HardDrive, '/sdcard'),
        null,
        folder('下载', Download, '/sdcard/Download'),
        folder('相册', Camera, '/sdcard/DCIM/Camera', '/sdcard/DCIM'),
        folder('截图', ScanLine, '/sdcard/Pictures/Screenshots', '/sdcard/DCIM/Screenshots'),
        folder('图片', Image, '/sdcard/Pictures'),
        folder('视频', Film, '/sdcard/Movies'),
        folder('音乐', Music, '/sdcard/Music'),
        folder('文档', FileText, '/sdcard/Documents'),
        null,
        folder('Android/data', FolderCog, '/sdcard/Android/data')
      ])
    })
  }
  useEffect(() => {
    if (active) {
      const destination = link !== opened.current ? link?.path : undefined
      opened.current = link
      void go(destination || path)
    } else {
      show(undefined)
      setPopup(undefined)
      highlight(false)
    }
    return () => {
      generation.current++
    }
  }, [active, link])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => notice(''), 4500)
    return () => clearTimeout(timer)
  }, [message])
  async function perform(task: Promise<string | null>, refresh = false) {
    setBusy(true)
    notice('')
    fail('')
    let result: string | null = '',
      problem = ''
    try {
      result = await task
    } catch (e) {
      problem = reason(e)
    }
    if (refresh && result !== null) await go(path)
    if (result) notice(result)
    if (problem) fail(problem)
    setBusy(false)
  }
  async function openDestination(row: Transfer) {
    if (row.type === '上传') {
      await go(row.destination.slice(0, row.destination.lastIndexOf('/')) || root)
      return
    }
    try {
      await bridge.run(serial, 'revealDownload', row.id)
    } catch (e) {
      notice('')
      fail(reason(e))
    }
  }
  function open(file: Entry) {
    if (locked) return
    if (file.dir) return void go(full(file))
    select([file])
    if (/\.(pdf|webm|mkv|mov|mp4|avi|m4v)$/i.test(file.name)) show('preview')
    else if (/\.(txt|log|csv|md|json|xml|png|gif|bmp|webp|jpe?g|wav|mp3|flac|m4a)$/i.test(file.name))
      void perform(
        bridge.run(serial, 'openFile', full(file), String(file.bytes), file.sourceVersion ?? file.version)
      )
    else show('preview')
  }
  function menu(event: MouseEvent, rows: Entry[]) {
    event.preventDefault()
    if (locked) return
    select(rows)
    const [row] = rows
    const copyPaths = () =>
      window.desktop.copyText(rows.map(full).join('\n')).catch((error) => fail(reason(error)))
    if (rows.length > 1) {
      const targets = rows.map(({ name, bytes, dir, version, sourceVersion }) => ({
        name,
        bytes,
        dir,
        version,
        sourceVersion
      }))
      setPopup({
        x: event.clientX,
        y: event.clientY,
        items: [
          { title: '批量下载', run: () => perform(bridge.runFiles(serial, 'download', path, targets)) },
          { title: '复制路径', run: copyPaths },
          null,
          { title: '批量删除', run: () => perform(bridge.runFiles(serial, 'delete', path, targets), true) }
        ]
      })
      return
    }
    setPopup({
      x: event.clientX,
      y: event.clientY,
      items: row
        ? [
            { title: '打开', run: () => open(row) },
            ...(!row.dir ? [{ title: '预览', run: () => show('preview') }] : []),
            {
              title: '下载',
              run: () =>
                perform(
                  bridge.run(
                    serial,
                    row.dir ? 'pullFolder' : 'pull',
                    full(row),
                    String(row.bytes),
                    row.sourceVersion ?? row.version
                  )
                )
            },
            { title: '复制路径', run: copyPaths },
            null,
            { title: '删除', run: () => perform(bridge.run(serial, 'delete', full(row), row.version), true) },
            { title: '重命名', run: () => show('rename') }
          ]
        : [
            { title: '上传', run: () => perform(bridge.run(serial, 'push', path), true) },
            { title: '新建文件夹', run: () => show('mkdir') },
            { title: '刷新', run: () => go(path) }
          ]
    })
  }
  return (
    <div className="device-files">
      <div className="device-toolbar">
        <button
          title="后退"
          disabled={busy || reading || !index}
          onClick={() => go(history[index - 1], { position: index - 1 })}
        >
          <ArrowLeft />
        </button>
        <button
          title="前进"
          disabled={busy || reading || index >= history.length - 1}
          onClick={() => go(history[index + 1], { position: index + 1 })}
        >
          <ArrowRight />
        </button>
        <button
          title="上一级"
          disabled={busy || reading || path === '/'}
          onClick={() => go(path.slice(0, path.lastIndexOf('/')))}
        >
          <ArrowUp />
        </button>
        <button title="刷新" disabled={busy || reading} onClick={() => go(path)}>
          <RefreshCw />
        </button>
        <button
          className="quick-access"
          aria-haspopup="menu"
          aria-expanded={!!popup?.quick}
          disabled={busy || reading || editing || !active}
          onClick={(e) => quickAccess(e.currentTarget)}
        >
          <FolderOpen />
          快速访问
          <ChevronDown />
        </button>
        <div
          ref={bar}
          className="device-path"
          inert={busy || reading}
          onInput={() => edit(true)}
          onBlurCapture={() => edit(false)}
          onKeyDownCapture={(e) => {
            if (e.nativeEvent.isComposing) return e.stopPropagation()
            if (!(e.target instanceof HTMLInputElement) || !['Enter', 'Escape'].includes(e.key)) return
            e.stopPropagation()
            e.preventDefault()
            if (e.key === 'Escape') e.target.value = path
            e.target.blur()
          }}
        >
          <PathBar
            key={barVersion}
            rootLabel="存储"
            theme={theme}
            path={path}
            onChange={(next) => void go(next)}
          />
        </div>
        <Filter
          value={query}
          set={(q) => {
            filter(q)
            select([])
          }}
        />
        <i />
        <button title="图标视图" aria-pressed={!prefs.list} onClick={() => update({ list: false })}>
          <LayoutGrid />
        </button>
        <button title="列表视图" aria-pressed={prefs.list} onClick={() => update({ list: true })}>
          <List />
        </button>
        <i />
        <button
          title="传输"
          className={transfers.some((t) => !t.ended) ? 'running' : ''}
          aria-pressed={prefs.transfers}
          onClick={() => update({ transfers: !prefs.transfers })}
        >
          <ArrowUpDown />
        </button>
        <button title="预览" aria-pressed={prefs.preview} onClick={() => update({ preview: !prefs.preview })}>
          <Eye />
        </button>
      </div>
      <div className="device-panes">
        <Split direction="vertical" onResize={([a, b]) => update({ bottom: (b * 100) / (a + b) })}>
          <Pane weight={100 - prefs.bottom} minSize={170}>
            <Split onResize={([a, b]) => update({ right: (b * 100) / (a + b) })}>
              <Pane weight={100 - prefs.right} minSize={320}>
                <div
                  className={'device-list' + (dragging ? ' drop' : '')}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (!locked && e.dataTransfer.types.includes('Files')) {
                      e.dataTransfer.dropEffect = 'copy'
                      highlight(true)
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) highlight(false)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    highlight(false)
                    const files = Array.from(e.dataTransfer.files)
                    if (!locked && files.length) void perform(bridge.uploadDrop(serial, path, files), true)
                  }}
                >
                  <FileSelection
                    theme={theme}
                    list={prefs.list}
                    files={files}
                    selection={selection}
                    select={select}
                    locked={locked}
                    open={open}
                    menu={menu}
                  />
                  {!files.length && (
                    <div className="device-placeholder">
                      {reading ? '正在读取…' : query ? '没有匹配的文件' : '没有文件'}
                    </div>
                  )}
                  {dragging && <div className="device-placeholder">松开以上传到 {path}</div>}
                </div>
              </Pane>
              <Pane weight={prefs.right} minSize={180} visible={prefs.preview} className="device-preview">
                {active &&
                  prefs.preview &&
                  dialog !== 'preview' &&
                  (selection.length > 1 ? (
                    <SelectionSummary rows={selection} />
                  ) : (
                    <FilePreview
                      key={previewKey}
                      file={selected}
                      serial={serial}
                      theme={theme}
                      path={selected ? full(selected) : path}
                    />
                  ))}
              </Pane>
            </Split>
          </Pane>
          <Pane visible={prefs.transfers} weight={prefs.bottom} minSize={100} className="device-transfers">
            {prefs.transfers && (
              <FileTransfers
                rows={transfers}
                navigating={busy || reading || editing}
                openDestination={openDestination}
              />
            )}
          </Pane>
        </Split>
      </div>
      {(error || message || busy || (data?.partial && path !== root)) && (
        <div className="adb-status" role="status">
          <span className={error ? 'error' : ''} title={error || message}>
            {error || (busy ? '正在执行…' : message || '部分条目无权读取')}
          </span>
          {(error || message) && (
            <button
              onClick={() => {
                notice('')
                fail('')
              }}
            >
              关闭
            </button>
          )}
        </div>
      )}
      {active &&
        popup &&
        createPortal(
          <Menu popup={popup} close={() => setPopup(undefined)} />,
          document.querySelector('.shell')!
        )}
      {active && dialog && dialog !== 'preview' && (
        <FieldDialog
          title={dialog === 'mkdir' ? '新建文件夹' : '重命名'}
          initial={dialog === 'mkdir' ? '' : selected?.name}
          close={() => show(undefined)}
          submit={(name) => {
            if (dialog === 'mkdir') void perform(bridge.run(serial, 'mkdir', path, name), true)
            else if (selected && name !== selected.name)
              void perform(bridge.run(serial, 'rename', full(selected), name, selected.version), true)
          }}
        />
      )}
      {active && dialog === 'preview' && selected && (
        <FlatDialog title={selected.name} width={800} onCancel={() => show(undefined)}>
          <div className="device-preview large">
            <FilePreview
              key={previewKey}
              serial={serial}
              theme={theme}
              file={selected}
              path={full(selected)}
            />
          </div>
        </FlatDialog>
      )}
    </div>
  )
}
