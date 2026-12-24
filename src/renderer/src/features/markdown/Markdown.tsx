import { useEffect, useReducer, useRef, useState } from 'react'
import {
  FilePlus2,
  FolderOpen,
  FolderTree,
  ImagePlus,
  ListTree,
  PanelLeft,
  Save,
  FilesIcon,
  X
} from 'lucide-react'
import { useDormant } from '../useDormant'
import { useCommand } from '../shared'
import { useApp } from '../../store'
import { Files } from './Files'
import { mountEditor, modes, watchImages, watchTheme, type Mode } from './editor'
import { Workspace } from './workspace'
import './markdown.scss'

export default function Markdown() {
  const [, update] = useReducer((value) => value + 1, 0)
  const [model] = useState(() => new Workspace(update))
  const [menu, setMenu] = useState<{ x: number; y: number }>()
  const host = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const selected = useRef<HTMLButtonElement>(null)
  const active = useApp((s) => s.routes[s.cursor] === 'markdown')
  const tab = model.current
  const ready = !!model.editor
  const dormant = useDormant(active)
  useCommand('markdown', model.command)
  useEffect(() => {
    if (!ready || model.mode !== 'sv') return
    model.source?.setDormant(dormant)
  }, [dormant, ready, model, model.mode])
  useEffect(() => {
    const root = host.current!
    let stopTheme: (() => void) | undefined
    const stopImages = watchImages(root, model.image)
    void mountEditor(root, model.sync, (editor) => {
      model.attach(editor)
      stopTheme = watchTheme(root, editor)
    }).catch(model.fail)
    root.addEventListener('paste', model.paste, true)
    window.addEventListener('beforeunload', model.leave)
    return () => {
      root.removeEventListener('paste', model.paste, true)
      window.removeEventListener('beforeunload', model.leave)
      stopImages()
      stopTheme?.()
      model.source?.destroy()
      model.editor?.destroy()
    }
  }, [model])
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tab])
  useEffect(() => {
    if (!active) return
    const shortcut = (e: KeyboardEvent) => {
      if (e.isComposing || document.querySelector('dialog[open]')) return
      const key = e.key.toLowerCase()
      if (key === 'escape') setMenu(undefined)
      if (!e.metaKey && !e.ctrlKey) return
      if (e.altKey && !e.shiftKey && /^Digit[789]$/.test(e.code)) {
        e.preventDefault()
        e.stopPropagation()
        model.changeMode(e.code === 'Digit9' ? 'sv' : e.code === 'Digit8' ? 'ir' : 'wysiwyg')
      } else if (key === 'v' && e.shiftKey) {
        e.preventDefault()
        e.stopPropagation()
        void model.plain()
      } else if (['s', 'n', 'o'].includes(key)) {
        e.preventDefault()
        e.stopPropagation()
        if (key === 's') model.save(model.current, e.shiftKey)
        if (key === 'n') model.create()
        if (key === 'o') void model.open()
      }
    }
    window.addEventListener('keydown', shortcut, true)
    return () => window.removeEventListener('keydown', shortcut, true)
  }, [active, model])
  return (
    <section className="md-workspace" aria-label="Markdown 管理器" onMouseDown={() => setMenu(undefined)}>
      <div className="md-actions">
        {model.folder && (
          <button
            title="文件目录"
            aria-pressed={model.filesVisible}
            onClick={() => {
              model.filesVisible = !model.filesVisible
              update()
            }}
          >
            <PanelLeft />
          </button>
        )}
        <button onClick={() => model.create()}>
          <FilePlus2 />
          新建
        </button>
        <button onClick={() => void model.open()}>
          <FolderOpen />
          打开文件
        </button>
        <button onClick={() => void model.chooseFolder()}>
          <FolderTree />
          打开文件夹
        </button>
        <i />
        <button disabled={!ready || tab.saving || model.busy} onClick={() => model.save()}>
          <Save />
          保存
        </button>
        <button disabled={!ready || tab.saving || model.busy} onClick={() => model.save(tab, true)}>
          <FilesIcon />
          另存为
        </button>
        <button disabled={!ready || model.busy} onClick={() => input.current?.click()}>
          <ImagePlus />
          插入图片
        </button>
        <input
          hidden
          ref={input}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
          onChange={(e) => {
            void model.addImages(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <div className="md-spacer" />
        <button disabled={!ready} aria-pressed={model.outline} onClick={() => model.toggleOutline()}>
          <ListTree />
          文档大纲
        </button>
      </div>
      <div className="md-body">
        {model.filesVisible && model.folder && (
          <Files
            root={model.folder}
            active={tab.id}
            open={(id) => void model.open(id)}
            version={model.version}
            refresh={() => {
              model.version++
              update()
            }}
          />
        )}
        <div className="md-main">
          <div className="md-tabs" role="tablist">
            {model.tabs.map((item, i) => (
              <div key={i} className={item === tab ? 'selected' : ''}>
                <button
                  role="tab"
                  aria-selected={item === tab}
                  ref={item === tab ? selected : null}
                  onClick={() => {
                    if (item !== tab) model.select(item)
                  }}
                  title={item.name}
                >
                  {item.dirty && <b aria-label="未保存" />}
                  <span>{item.name}</span>
                </button>
                <button
                  disabled={item.saving || model.busy}
                  aria-label={'关闭 ' + item.name}
                  onClick={() => model.close(item)}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
          {(tab.error || model.notice) && (
            <div className="md-alert" role="alert">
              {tab.error || model.notice}
            </div>
          )}
          <div
            className="md-editor"
            onContextMenu={(e) => {
              if (!(e.target as HTMLElement).closest('[contenteditable=true]')) return
              e.preventDefault()
              setMenu({ x: Math.min(e.clientX, innerWidth - 200), y: Math.min(e.clientY, innerHeight - 130) })
            }}
            onDragOverCapture={(e) => {
              if (e.dataTransfer.types.includes('Files')) e.preventDefault()
            }}
            onDropCapture={(e) => {
              if (e.dataTransfer.files.length) {
                e.preventDefault()
                e.stopPropagation()
                void model.addImages(Array.from(e.dataTransfer.files))
              }
            }}
          >
            <div ref={host} />
            {!ready && <div className="md-loading">正在加载编辑器…</div>}
          </div>
        </div>
      </div>
      <div className="md-status">
        <span role="status">
          {model.busy
            ? '处理图片…'
            : tab.saving
              ? '正在保存…'
              : tab.dirty
                ? '未保存'
                : tab.id
                  ? '已保存'
                  : '新文档'}
        </span>
        <label title="已保存的文件在停止输入 1 秒后自动保存">
          <input type="checkbox" checked={model.auto} onChange={() => model.toggleAuto()} />
          自动保存
        </label>
        <span>{tab.text.replace(/\s/g, '').length} 字符</span>
        <span title="直接粘贴网页和 AI 回答，自动转换为 Markdown。按 Ctrl / ⌘ + Shift + V 粘贴纯文本">
          智能粘贴
        </span>
        <div className="md-spacer" />
        {(Object.keys(modes) as Mode[]).map((mode) => (
          <button
            key={mode}
            disabled={!ready}
            aria-pressed={model.mode === mode}
            onClick={() => model.changeMode(mode)}
          >
            {modes[mode]}
          </button>
        ))}
      </div>
      {menu && (
        <div
          className="md-popup"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          onClick={() => setMenu(undefined)}
        >
          <button onClick={() => document.execCommand('copy')}>复制</button>
          <button onClick={() => document.execCommand('cut')}>剪切</button>
          <button onClick={() => void model.plain()}>粘贴为 Markdown 源码</button>
        </div>
      )}
    </section>
  )
}
