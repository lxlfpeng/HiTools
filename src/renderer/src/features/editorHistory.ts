import { history, historyField } from '@codemirror/commands'
import { Compartment, EditorState, StateEffect, StateField, Transaction } from '@codemirror/state'

// Count large replacements, including pasted data that can move to the redo stack.
// Ordinary typing keeps CodeMirror's default grouping and depth, even in huge files.
const budget = 8 * 1024 * 1024
const consumed = StateEffect.define<number>()
const cost = StateField.define({
  create: () => 0,
  update(value, tr) {
    return tr.effects.find((e) => e.is(consumed))?.value ?? value
  }
})
const reset = new Compartment()
const empty = EditorState.create({ extensions: history() }).field(historyField)
const freshHistory = () => empty

export const editorHistory = [
  history(),
  cost,
  reset.of([]),
  EditorState.transactionExtender.of((tr) => {
    if (
      !tr.docChanged ||
      tr.isUserEvent('undo') ||
      tr.isUserEvent('redo') ||
      tr.annotation(Transaction.addToHistory) === false
    )
      return null
    let size = 0
    tr.changes.iterChangedRanges((from, to, start, end) => {
      size += Math.max(to - from, end - start)
    })
    if (size < 64 * 1024) return null
    const previous = tr.startState.field(cost)
    // Reset *before* applying the edit so even an oversized operation can be undone.
    if (previous && previous + size > budget)
      return { effects: [reset.reconfigure(historyField.init(freshHistory)), consumed.of(size)] }
    return { effects: consumed.of(previous + size) }
  })
]
