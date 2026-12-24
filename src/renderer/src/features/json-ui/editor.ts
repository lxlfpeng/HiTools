import { EditorState, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, highlightActiveLine, keymap } from '@codemirror/view'
import { defaultKeymap, historyKeymap, insertTab, indentLess } from '@codemirror/commands'
import {
  foldKeymap,
  foldedRanges,
  indentUnit,
  syntaxTree,
  bracketMatching,
  matchBrackets,
  unfoldEffect
} from '@codemirror/language'
import { editorHistory } from '../editorHistory'
import { sourceEndings } from './lineEndings'
import { jsonGutter } from './gutter'
import { json } from '@codemirror/lang-json'
import { colorPlugin } from './colors'
import type { Hit } from '../formatJson'

const match = StateEffect.define<Hit | undefined>()
const highlight = StateField.define({
  create: () => Decoration.none,
  update(ranges, transaction) {
    if (transaction.docChanged) return Decoration.none
    for (const change of transaction.effects)
      if (change.is(match)) {
        const hit = change.value
        return hit
          ? Decoration.set([Decoration.mark({ class: 'json-match' }).range(hit.from, hit.to)])
          : Decoration.none
      }
    return ranges
  },
  provide: (field) => EditorView.decorations.from(field)
})
export function showHit(view: EditorView, hit?: Hit) {
  const effects: StateEffect<unknown>[] = [match.of(hit)]
  if (hit && !view.hasFocus) {
    foldedRanges(view.state).between(hit.from, hit.to, (from, to) => {
      effects.push(unfoldEffect.of({ from, to }))
    })
    effects.push(EditorView.scrollIntoView(hit.from))
  }
  view.dispatch({ effects })
}
const matching = bracketMatching({
  afterCursor: false,
  renderMatch({ start, end, matched }) {
    if (!matched || !end) return []
    return [
      Decoration.mark({ class: 'cm-sourceBracket' }).range(start.from, start.to),
      Decoration.mark({ class: 'cm-matchingBracket' }).range(end.from, end.to)
    ]
  }
})

function insideString(text: string) {
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '"') quoted = !quoted
  }
  return quoted
}

function insertBreak(view: EditorView) {
  const { state } = view
  const { from, to } = state.selection.main
  const line = state.doc.lineAt(from)
  const left = line.text.slice(0, from - line.from)
  const indent = left.match(/^[ \t]*/)![0]
  const before = left.trimEnd()
  const opener = before.at(-1)
  const at = line.from + before.length - 1
  // A recovering parser can mistake a brace inside an unfinished string for a new object.
  const opens =
    (opener === '{' || opener === '[') &&
    syntaxTree(state).resolveInner(at, 1).name === opener &&
    !insideString(before)
  const prefix = '\n' + indent + (opens ? '\t' : '')
  const close =
    opens &&
    opener === '{' &&
    from === to &&
    !line.text.slice(from - line.from).trim() &&
    !matchBrackets(state, at, 1)?.matched
  const insert = prefix + (close ? '\n' + indent + '}' + (from === state.doc.length ? '\n' : '') : '')
  const start = left.trim() ? from : line.from
  view.dispatch({
    changes: { from: start, to, insert },
    selection: { anchor: start + prefix.length },
    scrollIntoView: true,
    userEvent: 'input'
  })
  return true
}

export function createEditor(
  parent: HTMLElement,
  initial: string,
  changed: (undo: boolean) => void,
  extra: Extension[] = []
) {
  return new EditorView({ parent, state: jsonEditorState(initial, changed, extra) })
}
export function jsonEditorState(initial: string, changed: (undo: boolean) => void, extra: Extension[] = []) {
  return EditorState.create({
    doc: initial,
    extensions: [
      json(),
      colorPlugin,
      highlight,
      editorHistory,
      extra.length
        ? extra
        : [
            sourceEndings(initial),
            jsonGutter,
            matching,
            keymap.of([
              { key: 'Enter', run: insertBreak },
              { key: 'Tab', run: insertTab, shift: indentLess }
            ])
          ],
      highlightActiveLine(),
      EditorState.tabSize.of(extra.length ? 4 : 5),
      indentUnit.of(extra.length ? '    ' : '\t'),
      EditorView.contentAttributes.of({ 'aria-label': 'JSON 编辑器', spellcheck: 'false' }),
      keymap.of([...historyKeymap, ...foldKeymap, ...defaultKeymap]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged)
          changed(update.transactions.some((t) => t.isUserEvent('undo') || t.isUserEvent('redo')))
      })
    ]
  })
}
