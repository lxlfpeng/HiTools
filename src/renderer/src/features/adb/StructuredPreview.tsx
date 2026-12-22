import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { grammar } from '../code/grammar'
import { xmlLanguage } from '@codemirror/lang-xml'
import {
  foldGutter,
  foldNodeProp,
  forceParsing,
  HighlightStyle,
  syntaxHighlighting
} from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { Check, Copy, Undo2, WandSparkles } from 'lucide-react'
import type { PreviewFormat } from './previewKind'

// Long Android view tags can have dozens of attributes. Fold them independently
// of the element's child nodes.
const previewXml = xmlLanguage.configure({
  props: [
    foldNodeProp.add({
      'OpenTag SelfClosingTag': (node) => {
        const name = node.getChild('TagName')
        return name && node.lastChild ? { from: name.to, to: node.lastChild.from } : null
      }
    })
  ]
})

const colors = HighlightStyle.define([
  { tag: [tags.propertyName, tags.tagName, tags.className], color: 'var(--code-key)', fontWeight: 'bold' },
  { tag: [tags.attributeName, tags.function(tags.variableName)], color: 'var(--accent-link)' },
  { tag: [tags.string, tags.attributeValue], color: 'var(--code-string)' },
  { tag: tags.number, color: 'var(--code-number)' },
  { tag: [tags.keyword, tags.bool, tags.null], color: 'var(--code-literal)' },
  { tag: [tags.comment, tags.processingInstruction], color: 'var(--muted)' }
])

export function StructuredPreview({
  text,
  format,
  truncated
}: {
  text: string
  format: PreviewFormat
  truncated: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const structured = format === 'JSON' || format === 'XML'
  const canFormat = !truncated && !!text.trim()
  const [busy, setBusy] = useState(structured && canFormat)
  const [formatted, setFormatted] = useState<string>()
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const pretty = formatted !== undefined
  const value = formatted ?? text

  useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: value,
      extensions: [
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.contentAttributes.of({ 'aria-label': format + ' 预览', tabindex: '0' }),
        EditorView.lineWrapping,
        lineNumbers(),
        format === 'XML' ? previewXml : grammar[format],
        syntaxHighlighting(colors),
        ...(pretty
          ? [
              foldGutter(),
              EditorState.phrases.of({
                'Fold line': '折叠',
                'Unfold line': '展开',
                'folded code': '已折叠的内容'
              })
            ]
          : [])
      ]
    })
    // Make top-level folds available even when the closing tag is off screen.
    if (pretty) forceParsing(view, view.state.doc.length, 16)
    return () => view.destroy()
  }, [format, pretty, value])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])

  useEffect(() => {
    if (!busy) return
    let worker: Worker | undefined
    function fail() {
      setError('无法美化，已保留原文')
      setBusy(false)
    }
    try {
      // Avoid loading the web and SQL formatters for automatic JSON/XML previews.
      worker = structured
        ? new Worker(new URL('./preview.worker.ts', import.meta.url), { type: 'module' })
        : new Worker(new URL('../code/format.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }) => {
        setFormatted(data.value)
        setError(data.error?.split('\n')[0] ?? '')
        setBusy(false)
      }
      worker.onerror = worker.onmessageerror = fail
      worker.postMessage(
        structured
          ? { text, format }
          : { text: text.replace(/^\uFEFF/, ''), language: format, indent: 2, maxLength: 2_000_000 }
      )
    } catch {
      fail()
    }
    return () => worker?.terminate()
  }, [busy, text, format, structured])

  function toggle() {
    setError('')
    setCopied(false)
    if (pretty) setFormatted(undefined)
    else setBusy(true)
  }

  async function copy() {
    try {
      await window.desktop.copyText(value)
      setCopied(true)
      setError('')
    } catch {
      setCopied(false)
      setError('复制失败，请重试')
    }
  }

  return (
    <div className="structured-preview">
      <div className="device-toolbar">
        <span className="spacer">{format}</span>
        <button className="format-preview" disabled={!canFormat || busy} onClick={toggle}>
          {pretty ? <Undo2 /> : <WandSparkles />}
          {busy ? '美化中…' : pretty ? '查看原文' : '格式美化'}
        </button>
        <button title="复制预览内容" aria-label="复制预览内容" disabled={busy} onClick={copy}>
          {copied ? <Check /> : <Copy />}
        </button>
      </div>
      {truncated && <div className="preview-note">仅预览前 100,000 个字符，内容不完整，无法美化</div>}
      {error && (
        <div className="preview-note error" role="alert">
          {error}
        </div>
      )}
      <div ref={host} className="preview-code" />
    </div>
  )
}
