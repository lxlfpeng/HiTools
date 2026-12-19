// Run with node --experimental-strip-types --expose-gc tests/jsonEndings.mjs
import assert from 'node:assert/strict'
import { EditorState } from '@codemirror/state'
import { history, undo, redo } from '@codemirror/commands'
import { sourceEndings, sourceText } from '../src/renderer/src/features/json-ui/lineEndings.ts'

function benchmark(sep) {
  const doc = '[' + sep + ('    1,' + sep).repeat(99999) + '    0' + sep + ']'
  let state = EditorState.create({ doc, extensions: [history(), sourceEndings(doc)] })
  const dispatch = (transaction) => {
    state = transaction.state
  }
  global.gc()
  const before = process.memoryUsage().heapUsed
  const start = performance.now()
  for (let n = 0; n < 50; n++) {
    const from = state.doc.line(2 + n).from
    dispatch(state.update({ changes: { from, insert: '\n' }, userEvent: 'input', time: 1000 * n }))
  }
  const ms = (performance.now() - start) / 50
  global.gc()
  const retained = (process.memoryUsage().heapUsed - before) / 1048576
  const edited = '[' + sep + '\n'.repeat(50) + doc.slice(1 + sep.length)
  assert.equal(sourceText(state), edited)
  for (let n = 0; n < 50; n++) assert.ok(undo({ state, dispatch }))
  assert.equal(sourceText(state), doc)
  for (let n = 0; n < 50; n++) assert.ok(redo({ state, dispatch }))
  assert.equal(sourceText(state), edited)
  console.log({ sep, retainedMiB: retained, msPerEdit: ms })
  return retained
}
const lf = benchmark('\n')
const crlf = benchmark('\r\n')
// Storing 50 independent 100k-entry arrays costs at least 19 MiB even with compressed pointers.
assert.ok(crlf - lf < 12, 'CRLF history retains full separator arrays per edit')

// Multiple disjoint changes in the same transaction use new-document line coordinates.
const mixed = 'a\r\nb\rc\nd\r\ne'
let state = EditorState.create({ doc: mixed, extensions: [history(), sourceEndings(mixed)] })
const dispatch = (tr) => {
  state = tr.state
}
dispatch(
  state.update({
    changes: [
      { from: 1, insert: '\n\n' },
      { from: 3, to: 4, insert: ' ' },
      { from: 6, to: 7, insert: 'D' }
    ]
  })
)
assert.equal(sourceText(state), 'a\n\n\r\nb c\nD\r\ne')
assert.equal(sourceText(state, 3, 10), '\r\nb c\nD\r\n')
assert.ok(undo({ state, dispatch }))
assert.equal(sourceText(state), mixed)
assert.ok(redo({ state, dispatch }))
assert.equal(sourceText(state), 'a\n\n\r\nb c\nD\r\ne')
