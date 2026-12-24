import test from 'node:test'
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { isolateHistory, undo, undoDepth, redo } from '@codemirror/commands'
import { editorHistory } from '../src/renderer/src/features/editorHistory.ts'
import {
  sourceEndings,
  sourceText,
  replaceEndings
} from '../src/renderer/src/features/json-ui/lineEndings.ts'

test('large replacements rotate history while preserving the latest undo, redo and mixed endings', () => {
  const sample = (i) => 'x'.repeat(1024 * 1024) + '\r\n' + i + '\rline\n'
  let state = EditorState.create({ doc: sample(0), extensions: [editorHistory, sourceEndings(sample(0))] })
  const dispatch = (tr) => {
    state = tr.state
  }
  for (let i = 1; i <= 24; i++) {
    const text = sample(i)
    dispatch(
      state.update({
        changes: { from: 0, to: state.doc.length, insert: text },
        effects: replaceEndings(text),
        annotations: isolateHistory.of('full')
      })
    )
    assert.ok(undoDepth(state) <= 8)
    assert.ok(undo({ state, dispatch }))
    assert.equal(sourceText(state) === sample(i - 1), true)
    assert.ok(redo({ state, dispatch }))
    assert.equal(sourceText(state) === text, true)
  }
})
test('small edits keep their individual undo steps in a large document', () => {
  let state = EditorState.create({ doc: 'a'.repeat(1024 * 1024), extensions: editorHistory })
  for (let i = 0; i < 60; i++)
    state = state.update({ changes: { from: i, insert: 'x' }, annotations: isolateHistory.of('full') }).state
  assert.equal(undoDepth(state), 60)
})

test('a replacement larger than the budget can still be undone and redone', () => {
  let state = EditorState.create({ doc: 'before', extensions: editorHistory })
  const dispatch = (tr) => {
    state = tr.state
  }
  const length = 9 * 1024 * 1024
  dispatch(state.update({ changes: { from: 0, to: 6, insert: 'a'.repeat(65536) } }))
  dispatch(state.update({ changes: { from: 0, to: 65536, insert: 'b'.repeat(length) } }))
  assert.equal(undoDepth(state), 1)
  assert.ok(undo({ state, dispatch }))
  assert.equal(state.doc.length, 65536)
  assert.ok(redo({ state, dispatch }))
  assert.equal(state.doc.length, length)
})
