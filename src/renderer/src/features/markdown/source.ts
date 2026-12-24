import { EditorState, type ChangeSpec } from '@codemirror/state'
import { EditorView, keymap, placeholder } from '@codemirror/view'
import {
  defaultKeymap,
  historyKeymap,
  isolateHistory,
  redo,
  redoDepth,
  undo,
  undoDepth,
  indentWithTab
} from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { syntaxHighlighting, HighlightStyle, syntaxTree } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import type Vditor from 'vditor'
import { editorHistory } from '../editorHistory'
import { sourceEndings, sourceText } from '../json-ui/lineEndings'
import { separateBlocks } from './paste'

const colors = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--accent-link)', fontWeight: 'bold' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--accent-link)', textDecoration: 'underline' },
  { tag: [tags.monospace, tags.processingInstruction], color: 'var(--code-literal)' }
])

const shortcuts: Record<string, string> = {
  b: 'bold',
  i: 'italic',
  d: 'strike',
  k: 'link',
  l: 'list',
  j: 'check',
  ';': 'quote',
  'Shift-h': 'line',
  u: 'code',
  g: 'inline-code',
  m: 'table'
}
const inline: Record<string, [string, string]> = {
  bold: ['**', '**'],
  italic: ['*', '*'],
  strike: ['~~', '~~'],
  link: ['[', '](https://)'],
  'inline-code': ['`', '`']
}
const prefixes: Record<string, string> = { list: '- ', 'ordered-list': '1. ', check: '- [ ] ', quote: '> ' }

// Lezer parses ***text*** as nested emphasis. Only unwrap an exact
// match, not a single star belonging to the adjacent ** marker.
function emphasisActive(state: EditorState, from: number, to: number, action: string) {
  const kind = action === 'bold' ? 'StrongEmphasis' : 'Emphasis'
  let node = syntaxTree(state).resolveInner(from, 1)
  while (node.parent && node.from >= from && node.to <= to) node = node.parent
  for (;;) {
    if (node.name !== 'StrongEmphasis' && node.name !== 'Emphasis') return false
    const width = node.name === 'StrongEmphasis' ? 2 : 1
    if (
      node.from !== from - width ||
      node.to !== to + width ||
      state.sliceDoc(node.from, from) !== '*'.repeat(width)
    )
      return false
    if (node.name === kind) return true
    if (!node.parent) return false
    from = node.from
    to = node.to
    node = node.parent
  }
}

// Vditor owns the preview and rich modes. Only CodeMirror transactions edit
// the split-view source. Never serialize the preview back into the document.
export class SourceEditor {
  private view: EditorView
  private editor: Vditor
  private toolbar: HTMLElement
  private change: (value: string) => void

  constructor(editor: Vditor, change: (value: string) => void) {
    this.editor = editor
    this.change = change
    this.view = new EditorView()
    editor.vditor.sv!.element.before(this.view.dom)
    this.toolbar = editor.vditor.toolbar!.element!
    this.toolbar.addEventListener('click', this.click, true)
    this.view.scrollDOM.addEventListener('scroll', this.scroll)
  }
  destroy() {
    this.toolbar.removeEventListener('click', this.click, true)
    this.view.scrollDOM.removeEventListener('scroll', this.scroll)
    this.view.destroy()
  }
  private scroll = () => {
    const source = this.view.scrollDOM
    const target = this.editor.vditor.preview!.element
    const range = source.scrollHeight - source.clientHeight
    if (range > 0) target.scrollTop = (source.scrollTop / range) * (target.scrollHeight - target.clientHeight)
  }
  private dormant = false
  setDormant(value: boolean) {
    if (this.dormant === value) return
    this.dormant = value
    this.preview(value ? '' : this.view.state.doc.toString())
  }
  private preview(text: string) {
    if (this.dormant) text = ''
    const { state } = this.view
    // renderPreview() uses the hidden split pane as its plain text input.
    this.editor.vditor.sv!.element.textContent = text
    this.editor.renderPreview()
    // Vditor skips outline rendering when the preview is blank.
    if (!text.trim()) this.editor.vditor.outline.render(this.editor.vditor)
    for (const [name, depth] of [
      ['undo', undoDepth],
      ['redo', redoDepth]
    ] as const)
      this.toolbar
        .querySelector('[data-type="' + name + '"]')
        ?.classList.toggle('vditor-menu--disabled', !depth(state))
  }
  get state() {
    return this.view.state
  }
  load(text: string, active: boolean, saved?: EditorState) {
    this.view.dom.hidden = !active
    if (!active) {
      // The owning tab has saved its EditorState. Do not pin it in the hidden view.
      this.view.setState(EditorState.create())
      return
    }
    this.view.setState(saved ?? this.createState(text))
    this.preview(this.view.state.doc.toString())
    this.view.focus()
  }
  private createState(text: string) {
    const commands = Object.entries(shortcuts).map(([key, action]) => ({
      key: 'Mod-' + key,
      run: () => this.format(action)
    }))
    for (let i = 1; i <= 6; i++) {
      commands.push({ key: 'Mod-Alt-' + i, run: () => this.format('heading', '#'.repeat(i) + ' ') })
    }
    return EditorState.create({
      doc: text,
      extensions: [
        markdown({ base: markdownLanguage, pasteURLAsLink: false }),
        syntaxHighlighting(colors),
        EditorView.editorAttributes.of({ class: 'md-source' }),
        EditorView.lineWrapping,
        editorHistory,
        sourceEndings(text),
        keymap.of([...commands, ...historyKeymap, indentWithTab, ...defaultKeymap]),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown 源码', spellcheck: 'false' }),
        placeholder('输入 Markdown，或直接粘贴网页、AI 回答和截图'),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return
          this.change(sourceText(update.state))
          this.preview(update.state.doc.toString())
        })
      ]
    })
  }
  inCode() {
    const { state } = this.view
    const node = syntaxTree(state).resolveInner(state.selection.main.head, -1)
    return (
      !!node.matchContext(['FencedCode']) ||
      !!node.matchContext(['InlineCode']) ||
      ['FencedCode', 'InlineCode', 'CodeBlock'].includes(node.name)
    )
  }
  insert(text: string, smart: boolean) {
    const { state } = this.view
    const { from, to } = state.selection.main
    if (smart)
      text = separateBlocks(
        text,
        state.sliceDoc(Math.max(0, from - 1), from),
        state.sliceDoc(to, Math.min(state.doc.length, to + 1))
      )
    this.view.focus()
    this.view.dispatch(state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true })
  }
  private click = (event: MouseEvent) => {
    if (this.view.dom.hidden) return
    const button = (event.target as Element).closest('button')
    if (!button || button.dataset.mode || button.dataset.type === 'headings') return
    const { type, value } = button.dataset
    if (!type && !value) return
    event.preventDefault()
    event.stopPropagation()
    if (value) button.parentElement!.style.display = 'none'
    this.view.focus()
    this.format(type ?? 'heading', value)
  }
  private format(action: string, heading?: string) {
    const view = this.view
    if (action === 'undo') return undo(view)
    if (action === 'redo') return redo(view)
    const { state } = view
    const { from, to } = state.selection.main
    const changes: ChangeSpec[] = []
    let anchor: number
    let head: number
    // Edit only delimiters, never replace the selected lines. This preserves
    // original per-line separators and keeps the selection on the text.
    if (inline[action]) {
      const [open, close] = inline[action]
      const unwrap =
        action === 'bold' || action === 'italic'
          ? emphasisActive(state, from, to, action)
          : from >= open.length &&
            state.sliceDoc(from - open.length, from) === open &&
            state.sliceDoc(to, to + close.length) === close
      if (unwrap) {
        changes.push({ from: from - open.length, to: from }, { from: to, to: to + close.length })
      } else {
        changes.push({ from, insert: open }, { from: to, insert: close })
      }
      anchor = from + (unwrap ? -open.length : open.length)
      head = anchor + to - from
    } else if (heading || prefixes[action]) {
      const first = state.doc.lineAt(from).number
      const last = state.doc.lineAt(from === to ? to : to - 1)
      const lines = Array.from({ length: last.number - first + 1 }, (_, i) => state.doc.line(first + i))
      const marker = (index: number) =>
        action === 'ordered-list' ? index + 1 + '. ' : heading || prefixes[action]
      const remove = lines.every((line, index) => line.text.startsWith(marker(index)))
      let end = last.to
      lines.forEach((line, index) => {
        const before = remove ? marker(index) : heading ? (line.text.match(/^#{1,6} /)?.[0] ?? '') : ''
        const insert = remove ? '' : marker(index)
        changes.push({ from: line.from, to: line.from + before.length, insert })
        end += insert.length - before.length
      })
      anchor = head = end
    } else if (action === 'code') {
      let length = 3
      for (const match of state.sliceDoc(from, to).matchAll(/`+/g))
        length = Math.max(length, match[0].length + 1)
      const fence = '`'.repeat(length)
      const start = separateBlocks(fence + '\n', state.sliceDoc(Math.max(0, from - 1), from), '')
      changes.push({ from, insert: start }, { from: to, insert: '\n' + fence + '\n\n' })
      anchor = head = from + start.length
    } else if (action === 'line' || action === 'table') {
      const block = action === 'line' ? '---' : '| col1 | col2 |\n| --- | --- |\n|  |  |'
      const insert = separateBlocks(block + '\n\n', state.sliceDoc(Math.max(0, from - 1), from), '')
      changes.push({ from, to, insert })
      anchor = head = from + insert.length
    } else return false
    view.dispatch({
      changes,
      selection: { anchor, head },
      annotations: isolateHistory.of('full'),
      userEvent: 'input',
      scrollIntoView: true
    })
    return true
  }
}
