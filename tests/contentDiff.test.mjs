import test from 'node:test'
import assert from 'node:assert/strict'
import { compareText } from '../src/renderer/src/features/diff/text.ts'
import { compareJson, visibleRows } from '../src/renderer/src/features/diff/json.ts'

test('text aligns insertions, deletions, replacements and original line numbers', () => {
  const result = compareText('one\nold\ntwo\nthree\nend', 'one\ntwo\nnew\nthree\nEND')
  assert.deepEqual(
    result.changes.map((c) => c.id),
    [1, 3, 5]
  )
  assert.deepEqual(result.counts, { added: 1, removed: 1, modified: 1 })
  assert.equal(result.rows[1].right, undefined)
  assert.equal(result.rows[2].left.number, 3)
  assert.equal(result.rows[2].right.number, 2)
  assert.equal(compareText('', 'a\n').counts.added, 2)
  assert.equal(compareText('a', 'a\n').changes.length, 1)
  assert.equal(compareText('a\rb\r\n', 'a\nb\n').changes.length, 0)
  assert.deepEqual(compareText('same\nold\nsame', 'same\nnew\nextra\nsame').counts, {
    added: 1,
    removed: 0,
    modified: 1
  })
})
test('text keeps original offsets in normalized, long and Unicode input', () => {
  const { rows, changes } = compareText(' Title  \r\n  Ab c\r尾', 'title\naBc\n尾', true, true)
  assert.equal(changes.length, 1)
  assert.equal(rows[0].left.text, ' Title  ')
  assert.deepEqual(rows[1].left.spans, [[4, 5]])
  assert.deepEqual(rows[1].right.spans, [])
  const p = 'x'.repeat(20000)
  assert.deepEqual(compareText(p + '旧中间😄' + p, p + '新中间😃' + p).rows[0].left.spans, [
    [20000, 20001],
    [20003, 20005]
  ])
  assert.deepEqual(compareText('甲👩‍💻', '甲👩‍🚀').rows[0].left.spans, [[1, 6]])
})
test('JSON matches object keys, arbitrary precision numbers and decoded strings', () => {
  const result = compareJson('{"b":{"x":1.000,"y":"a"},"a":-0}', '{"a":0.0,"b":{"y":"\\u0061","x":1e0}}')
  assert.equal(result.changes.length, 0)
  assert.equal(visibleRows(result.root, new Set(), false)[2].right.text, '    "x": 1e0,')
  assert.equal(compareJson('9007199254740992', '9007199254740993').counts.modified, 1)
  assert.equal(compareJson('1', '"1"').counts.modified, 1)
  assert.equal(compareJson('1e2147483649', '10e2147483648').changes.length, 0)
  assert.equal(compareJson('0', '-0.0e-2147483650').changes.length, 0)
})
test('JSON arrays preserve multiplicity and source indices, ordered insertions align', () => {
  assert.deepEqual(compareJson('[1,2,3]', '[1,0,2,3]').counts, { added: 1, removed: 0, modified: 0 })
  assert.equal(compareJson('[1,2]', '[2,1]').changes.length, 2)
  const a = '[{"id":1,"v":[2,3]},null,1,1]'
  assert.equal(compareJson(a, '[1.0,null,1,{"v":[3,2],"id":1}]', true).changes.length, 0)
  assert.equal(compareJson(a, '[1,null,{"v":[3,2],"id":1}]', true).counts.removed, 1)
  const { changes } = compareJson('[{"x":0},{"x":1}]', '[{"x":1},{"x":2}]', true)
  assert.equal(changes.length, 1)
  assert.equal(changes[0].left, '[0].x')
  assert.equal(changes[0].right, '[1].x')
})
test('JSON filtering and folding keep ancestors, count whole subtrees once and preserve valid values', () => {
  const a = '{"user":{"a.b":false,"old":null,"same":0},"z":[{},true]}'
  const b = '{"user":{"same":0,"a.b":true,"new":{"id":1,"tags":[]}},"z":"x\\ny"}'
  const { root, changes, counts } = compareJson(a, b)
  assert.deepEqual(counts, { added: 1, removed: 1, modified: 2 })
  assert.deepEqual(
    changes.map((c) => c.left ?? c.right),
    ['user["a.b"]', 'user.old', 'user.new', 'z']
  )
  const read = (rows, side) => JSON.parse(rows.map((row) => row[side]?.text).join('\n'))
  const all = visibleRows(root, new Set(), false)
  assert.deepEqual(read(all, 'left'), JSON.parse(a))
  assert.deepEqual(read(all, 'right'), JSON.parse(b))
  const filtered = visibleRows(root, new Set(), true)
  assert.deepEqual(read(filtered, 'right'), { user: { 'a.b': true, new: { id: 1, tags: [] } }, z: 'x\ny' })
  const folded = visibleRows(root, new Set([root.id]), false)
  assert.equal(folded.length, 1)
  assert.equal(folded[0].kind, 'modified')
})
test('JSON reports the offending side, duplicate keys and location', () => {
  assert.throws(() => compareJson('{\n"x":1,\n"x":2}', '{}'), { side: 'left', message: /重复.*\n第 3 行/ })
  assert.throws(() => compareJson('[]', '{}\n{}'), { side: 'right', message: /第 2 行/ })
})

test('long lines keep whole graphemes at both boundaries of the difference', () => {
  const p = 'x'.repeat(2000)
  for (const [a, b] of [
    ['👩‍💻', '👩‍🚀'],
    ['e\u0301', 'e\u0300'],
    ['a\u0301', 'b\u0301'],
    ['e', 'e\u0301'],
    ['👨‍💻', '👩‍💻']
  ]) {
    const row = compareText(p + a + p, p + b + p).rows[0]
    assert.deepEqual(row.left.spans, [[2000, 2000 + a.length]])
    assert.deepEqual(row.right.spans, [[2000, 2000 + b.length]])
  }
})

test('ignore case uses the same sigma folding for whole lines and inline changes', () => {
  for (const lower of ['οσ', 'ος']) {
    assert.equal(compareText('ΟΣ', lower, true).changes.length, 0)
    const row = compareText('ΟΣ!', lower + '?', true).rows[0]
    assert.deepEqual(row.left.spans, [[2, 3]])
    assert.deepEqual(row.right.spans, [[2, 3]])
  }
  assert.equal(compareText('ΟΣ', 'οσ').counts.modified, 1)
})
