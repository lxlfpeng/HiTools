import { invertedEffects } from '@codemirror/commands'
import { StateEffect, StateField, Text, type EditorState } from '@codemirror/state'

// A parallel CodeMirror Text shares unchanged branches with undo history.
// Each line labels the break following it. Empty lines represent ordinary
// LF (including newly inserted breaks). The last line has no terminator.
function endings(text: string) {
  if (!text.includes('\r')) return null
  const labels = text.match(/\r\n?|\n/g)!.map((s) => (s === '\r\n' ? 'CRLF' : s === '\r' ? 'CR' : ''))
  labels.push('')
  return Text.of(labels)
}
const restore = StateEffect.define<Text | null>()
const separators = StateField.define<Text | null>({
  create: () => null,
  update(previous, tr) {
    const reset = tr.effects.findLast((effect) => effect.is(restore))
    if (reset) return reset.value
    if (!previous || !tr.docChanged) return previous
    let next = previous
    tr.changes.iterChanges((from, to, start, _end, insert) => {
      const removed = tr.startState.doc.lineAt(to).number - tr.startState.doc.lineAt(from).number
      if (!removed && insert.lines === 1) return
      const line = tr.newDoc.lineAt(start).number
      next = next.replace(
        next.line(line).from,
        next.line(line + removed).from,
        Text.of(Array<string>(insert.lines).fill(''))
      )
    })
    return next
  }
})

export function sourceEndings(initial: string) {
  const original = endings(initial)
  return [
    separators.init(() => original),
    invertedEffects.of((tr) => {
      if (!tr.docChanged) return []
      const before = tr.startState.field(separators)
      if (!before && !tr.effects.some((effect) => effect.is(restore))) return []
      return [restore.of(before)]
    })
  ]
}
export function replaceEndings(text: string) {
  return restore.of(endings(text))
}
export function sourceText(state: EditorState, from = 0, to = state.doc.length) {
  const text = state.doc.sliceString(from, to)
  const breaks = state.field(separators)
  if (!breaks) return text
  const labels = breaks.iterLines(state.doc.lineAt(from).number)
  return text.replace(/\n/g, () => {
    const label = labels.next().value
    return label === 'CRLF' ? '\r\n' : label === 'CR' ? '\r' : '\n'
  })
}
