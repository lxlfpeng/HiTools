import type Vditor from 'vditor'
import type { MarkdownEntry, MarkdownFile, MarkdownImage } from '../../../../shared/markdown'
import { attachments, smartPaste } from './paste'
import { SourceEditor } from './source'
import { modes, showOutline, switchMode, type Mode } from './editor'

// Vditor 3.11 has a fixed 50-patch history and no public depth option.
// Only drop the oldest patches of a large document, keeping a baseline and undo.
function limitRichHistory(editor: Vditor, length: number) {
  if (length < 256 * 1024) return
  const mode = editor.getCurrentMode()
  const undo = editor.vditor.undo as Partial<Record<Mode, { undoStack?: unknown[] }>> | undefined
  const stack = undo?.[mode]?.undoStack
  const limit = Math.max(2, Math.floor((8 * 1024 * 1024) / length))
  if (Array.isArray(stack) && stack.length > limit) stack.splice(0, stack.length - limit)
}

const api = window.desktop.markdown
class DocumentTab {
  sourceState?: import('@codemirror/state').EditorState
  id?: string
  text = ''
  saved = ''
  edited = false
  error = ''
  saving = false
  timer?: number
  images: MarkdownImage[] = []
  name: string
  constructor(name: string, file?: MarkdownFile) {
    this.name = name
    this.id = file?.id
    this.text = this.saved = file?.text ?? ''
  }
  get dirty() {
    return this.text !== this.saved
  }
}

export class Workspace {
  editor?: Vditor
  source?: SourceEditor
  current = new DocumentTab('未命名.md')
  tabs = [this.current]
  folder?: MarkdownEntry
  filesVisible = false
  version = 0
  outline = false
  mode: Mode = 'sv'
  auto = true
  notice = ''
  busy = false
  private serial = 1
  private writing = Promise.resolve()
  private rendered = ''
  private switching = false
  private update: () => void
  constructor(update: () => void) {
    this.update = update
  }
  fail = (error: unknown) => {
    this.notice = String(error).replace(/^.*?Error: (?:Error: )?/, '')
    this.update()
  }

  // Vditor normalizes whitespace, fences and line endings on render. Keep the
  // original Markdown until the user actually changes the rendered document.
  sync = () => {
    const editor = this.editor
    if (!editor || this.switching) return
    if (editor.getCurrentMode() === 'sv') return
    const value = editor.getValue()
    limitRichHistory(editor, Math.max(this.rendered.length, value.length))
    if (editor.getCurrentMode() !== this.mode) {
      this.mode = editor.getCurrentMode()
      this.rendered = value
      this.update()
    } else if (value !== this.rendered) {
      this.rendered = value
      this.changed(value === '\n' ? '' : value)
    }
  }
  private changed(text: string) {
    if (this.mode !== 'sv') this.current.sourceState = undefined
    this.current.edited = true
    this.current.text = text
    this.notice = ''
    this.schedule(this.current)
    this.update()
  }
  private schedule(tab: DocumentTab) {
    clearTimeout(tab.timer)
    if (tab.dirty && tab.id && this.auto && !tab.error && !tab.saving) {
      tab.timer = window.setTimeout(() => this.save(tab), 1000)
    }
  }
  toggleAuto() {
    this.auto = !this.auto
    this.tabs.forEach((tab) => this.schedule(tab))
    this.update()
  }
  attach(editor: Vditor) {
    this.editor = editor
    this.source = new SourceEditor(editor, (text) => this.changed(text))
    this.load()
    this.update()
  }
  private load() {
    this.source!.load(this.current.text, this.mode === 'sv', this.current.sourceState)
    if (this.mode === 'sv') {
      this.current.sourceState = undefined
      this.rendered = ''
    } else {
      const editor = this.editor!
      editor.setValue(this.current.text, true)
      this.rendered = editor.getValue()
      editor.focus()
    }
  }
  select(tab: DocumentTab) {
    this.sync()
    if (this.mode === 'sv' && this.source) this.current.sourceState = this.source.state
    this.current = tab
    this.notice = ''
    if (this.editor) {
      this.switching = true
      try {
        this.load()
      } finally {
        this.switching = false
      }
    }
    this.update()
  }
  changeMode(mode: Mode) {
    const editor = this.editor
    if (!editor || this.mode === mode) return
    this.sync()
    this.switching = true
    try {
      if (this.mode === 'sv') this.current.sourceState = this.source!.state
      switchMode(editor, mode)
      this.mode = editor.getCurrentMode()
      this.load()
      showOutline(editor, this.outline)
    } finally {
      this.switching = false
    }
    this.update()
  }
  toggleOutline() {
    if (!this.editor) return
    this.outline = !this.outline
    showOutline(this.editor, this.outline)
    this.update()
  }
  create() {
    const tab = new DocumentTab('未命名 ' + ++this.serial + '.md')
    this.tabs.push(tab)
    this.select(tab)
  }
  close(tab: DocumentTab) {
    this.sync()
    if (tab.saving || this.busy || (tab.dirty && !api.discard(tab.name))) return
    clearTimeout(tab.timer)
    if (tab.id) api.release(tab.id)
    const index = this.tabs.indexOf(tab)
    this.tabs.splice(index, 1)
    if (!this.tabs.length) this.create()
    else if (tab === this.current) this.select(this.tabs[Math.min(index, this.tabs.length - 1)])
    else this.update()
  }
  leave = (event: BeforeUnloadEvent) => {
    this.sync()
    const dirty = this.tabs.filter((tab) => tab.dirty)
    if (
      this.busy ||
      this.tabs.some((tab) => tab.saving) ||
      (dirty.length && !api.discard(dirty.map((tab) => tab.name).join('、')))
    ) {
      event.preventDefault()
      event.returnValue = false
    }
  }
  async chooseFolder() {
    try {
      const folder = await api.chooseFolder()
      if (folder) {
        this.folder = folder
        this.filesVisible = true
        this.version++
        this.update()
      }
    } catch (error) {
      this.fail(error)
    }
  }
  async open(id?: string) {
    try {
      const item = id && this.tabs.find((tab) => tab.id === id)
      if (item) return this.select(item)
      const file = await api.open(id)
      if (!file) return
      const existing = this.tabs.find((tab) => tab.id === file.id)
      if (existing) return this.select(existing)
      this.sync()
      const tab = new DocumentTab(file.name, file)
      if (!this.current.id && !this.current.edited && !this.current.saving && !this.busy)
        this.tabs.splice(this.tabs.indexOf(this.current), 1)
      this.tabs.push(tab)
      this.select(tab)
    } catch (error) {
      this.fail(error)
    }
  }
  save(tab = this.current, as = false) {
    this.sync()
    if (tab.saving) return
    if (this.busy) {
      this.schedule(tab)
      return
    }
    clearTimeout(tab.timer)
    tab.saving = true
    tab.error = ''
    this.update()
    this.writing = this.writing.then(async () => {
      const { id, text, name } = tab
      try {
        const images = tab.images.filter((img) => text.includes(img.path))
        const saved = await api.save(id, name, text, images, as)
        if (!saved) return
        tab.id = saved.id
        tab.name = saved.name
        tab.saved = text
        // Bytes already on disk do not need to cross the bridge on every autosave.
        tab.images = tab.images.filter((image) => !images.includes(image))
        if (saved.id !== id) this.version++
      } catch (error) {
        tab.error = String(error).replace(/^.*Error: /, '')
      } finally {
        tab.saving = false
        this.schedule(tab)
        this.update()
      }
    })
  }

  private insert(text: string, smart = true) {
    const editor = this.editor
    if (!editor || !text) return
    this.sync()
    if (this.mode === 'sv') return this.source!.insert(text, smart)
    const empty = !this.current.text
    editor.focus()
    editor.insertMD(text)
    this.sync()
    if (empty) {
      this.rendered = editor.getValue()
      this.changed(text)
    }
  }
  paste = (event: ClipboardEvent) => {
    if (!event.clipboardData || !(event.target as HTMLElement).closest('[contenteditable=true]')) return
    event.preventDefault()
    event.stopPropagation()
    const data = event.clipboardData
    try {
      const plain = data.getData('text/plain')
      const html = data.getData('text/html')
      const md = data.getData('text/markdown') || data.getData('text/x-markdown')
      const files = Array.from(data.files).filter((file) => file.type.startsWith('image/'))
      if (files.length && !md) {
        if (/<img\b/i.test(html))
          return void this.addImages(files, (images) => smartPaste(plain, html, '', images))
        if (!plain || !html) return void this.addImages(files)
      }
      if (this.mode === 'sv' && this.source?.inCode() && plain) return this.insert(plain, false)
      const node = window.getSelection()?.anchorNode
      const inCode = (node instanceof Element ? node : node?.parentElement)?.closest('code')
      if (inCode && plain) {
        document.execCommand('insertText', false, plain)
        this.sync()
      } else this.insert(smartPaste(plain, html, md))
    } catch (error) {
      this.fail(error)
    }
  }
  async plain() {
    const tab = this.current
    try {
      const text = await window.desktop.pasteText()
      if (tab === this.current) this.insert(text, false)
    } catch (error) {
      this.fail(error)
    }
  }
  async addImages(files: File[], convert?: (images: MarkdownImage[]) => string) {
    if (this.busy || !files.length) return
    const tab = this.current
    this.busy = true
    this.update()
    try {
      const images = await attachments(files)
      if (tab !== this.current) throw Error('标签已切换，请重新粘贴图片')
      tab.images.push(...images)
      this.insert(convert ? convert(images) : images.map((img) => '![图片](' + img.path + ')').join('\n\n'))
    } catch (error) {
      this.fail(error)
    } finally {
      this.busy = false
      this.schedule(tab)
      this.update()
    }
  }
  image = async (path: string) => {
    const tab = this.current
    const image = tab.images.find((item) => item.path === path)
    if (image) {
      const file = new Blob([image.data.slice()], {
        type: 'image/' + path.split('.').pop()!.replace('jpg', 'jpeg')
      })
      return new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.readAsDataURL(file)
      })
    }
    if (tab.id) return api.image(tab.id, path)
  }
  command = (cmd: string) => {
    if (cmd === 'new') this.create()
    if (cmd === 'open') void this.open()
    if (cmd === 'save') this.save()
    if (cmd === 'layout') {
      const types = Object.keys(modes) as Mode[]
      this.changeMode(types[(types.indexOf(this.mode) + 1) % types.length])
    }
  }
}
