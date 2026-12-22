import { useLayoutEffect, useRef, type RefObject } from 'react'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, lineNumbers, keymap, placeholder } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting, indentUnit } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { html } from '@codemirror/lang-html'
import { xml } from '@codemirror/lang-xml'
import { sql } from '@codemirror/lang-sql'
import { css } from '@codemirror/lang-css'
import { javascript } from '@codemirror/lang-javascript'
import { yaml } from '@codemirror/lang-yaml'
import type { Language } from './languages'

const grammar = { HTML: html(), XML: xml(), SQL: sql(), CSS: css(), JavaScript: javascript(), YAML: yaml() }
const colors = HighlightStyle.define([
  { tag: [tags.propertyName, tags.tagName, tags.className], color: 'var(--code-key)' },
  { tag: [tags.keyword, tags.bool, tags.null], color: 'var(--code-literal)', fontWeight: 'bold' },
  { tag: [tags.attributeName, tags.function(tags.variableName)], color: 'var(--accent-link)' },
  { tag: [tags.string, tags.attributeValue, tags.regexp], color: 'var(--code-string)' },
  { tag: tags.number, color: 'var(--code-number)' },
  { tag: [tags.comment, tags.processingInstruction], color: 'var(--muted)' }
])
const settings = new Compartment()
interface Props {
  language: Language
  wrap: boolean
  indent: number
  editor?: RefObject<EditorView | null>
  onEdit?: (hasText: boolean) => void
  value?: string
}
export function CodeEditor({ language, wrap, indent, editor, onEdit, value }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const callback = useRef(onEdit)
  callback.current = onEdit
  useLayoutEffect(() => {
    const cm = new EditorView({
      parent: host.current!,
      extensions: [
        settings.of([]),
        lineNumbers(),
        syntaxHighlighting(colors),
        EditorView.contentAttributes.of({ 'aria-label': editor ? '原始代码' : '格式化结果', tabindex: '0' }),
        editor
          ? [
              history(),
              keymap.of([...defaultKeymap, ...historyKeymap]),
              placeholder('在此输入或粘贴代码'),
              EditorView.updateListener.of((update) => {
                if (update.docChanged) callback.current?.(update.state.doc.length > 0)
              })
            ]
          : [
              EditorState.readOnly.of(true),
              EditorView.editable.of(false),
              placeholder('格式化结果将在这里显示')
            ]
      ]
    })
    view.current = cm
    if (editor) editor.current = cm
    return () => {
      cm.destroy()
      view.current = null
      if (editor) editor.current = null
    }
  }, [editor])
  useLayoutEffect(() => {
    view.current!.dispatch({
      effects: settings.reconfigure([
        grammar[language],
        indentUnit.of(' '.repeat(indent)),
        wrap ? EditorView.lineWrapping : []
      ])
    })
  }, [language, indent, wrap])
  useLayoutEffect(() => {
    if (value === undefined) return
    const cm = view.current!
    cm.dispatch({
      changes: { from: 0, to: cm.state.doc.length, insert: value },
      selection: { anchor: 0 },
      scrollIntoView: true
    })
  }, [value])
  return <div className="format-editor" ref={host} />
}
