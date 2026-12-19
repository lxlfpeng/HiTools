import test from 'node:test'
import assert from 'node:assert/strict'
import { transform, formatJson, copyNode, searchJson } from '../src/renderer/src/features/formatJson.ts'

test('Swing JSON uses four spaces and preserves numbers and key order', () => {
  const input = '{"20":-0,"1":1.20e+9,"id":999999999999999999999,"str":"a,[]{}: \\"y\\""}'
  assert.equal(formatJson(formatJson(input), 0), input)
  assert.equal(
    formatJson('{"a":[true,null],"b":{}}'),
    '{\n    "a": [\n        true,\n        null\n    ],\n    "b": {}\n}'
  )
  assert.throws(() => formatJson('{x}'), /第 1 行/)
  assert.throws(() => formatJson('{"x":1,"x":2}'), /第 1 行，第 11 列/)
  assert.throws(() => formatJson('{} {}'), /只能输入一个 JSON 值/)
  assert.throws(() => formatJson('{"a":true,"\\u0061":0}'), /重复的键/)
  assert.throws(() => formatJson('['.repeat(256) + '0' + ']'.repeat(256)), /嵌套/)
})
test('escape has no outer quotes, unescape removes one layer without changing indentation', () => {
  const input = '{\n  "key": "a\\nb"\n}'
  const escaped = transform(input, 'escape')
  assert.equal(escaped.text, JSON.stringify(input).slice(1, -1))
  assert.equal(escaped.root, null)
  for (const value of [escaped.text, JSON.stringify(input)])
    assert.equal(transform(value, 'unescape').text, input)
})
test('tree paths and same-key values follow nearest enclosing array', () => {
  const { root, text } = transform('{"items":[{"a.b":"Hello"},{"a.b":"hello"}]}', 'format')
  const node = root.children[0].children[0].children[0]
  assert.equal(copyNode(root, node, '复制 路径'), 'items[0]["a.b"]')
  assert.equal(copyNode(root, node, '复制 同路径键值'), 'Hello\nhello\n')
  assert.equal(copyNode(root, node, '复制Key+Value'), '"a.b": "Hello"')
  const hits = searchJson(text, root, 'hello', false, '全部')
  assert.equal(hits.length, 2)
  assert.equal(text.slice(hits[0].from, hits[0].to), 'Hello')
  assert.equal(hits[0].node, node)
  assert.equal(searchJson(text, root, 'hello', true, '节点').length, 1)
})

test('malformed JSON reports the offending token at Swing line and column', () => {
  for (const [text, line, column] of [
    ['{\n"x": [1,],\n"b": 3\n}', 2, 9],
    ['{\n"enabled": truX,\n"name": "HiTools"\n}', 2, 12],
    ['{\r\n"enabled": undefined,\r\n"name": "HiTools"\r\n}', 2, 12],
    ['["中😀", ]', 1, 9],
    ['{"x": , "b":2}', 1, 7],
    ['{"x":1 "b":2}', 1, 8],
    ['[1.]', 1, 3],
    ['[1e+]', 1, 3],
    ['[2.5e]', 1, 3],
    ['[truefalse]', 1, 2],
    ['[+1]', 1, 3],
    ['[1+2]', 1, 3],
    ['{"a"+1}', 1, 5],
    ['[1 NaN]', 1, 4],
    ['[NaN]', 1, 5],
    ['[-Infinity]', 1, 11],
    ['["\\u123x"]', 1, 8],
    ['{"x":1', 1, 7]
  ])
    assert.throws(() => formatJson(text), new RegExp(`第 ${line} 行，第 ${column} 列$`), text)
})

test('unescaped CRLF and CR preserve original separators and source offsets without changing escaped string content', () => {
  const source = '{\r\n"a":10,\r"b":"Summer\\r\\nDay"\r\n}'
  const { text, root } = transform(JSON.stringify(source), 'unescape')
  assert.equal(text, source)
  assert.equal(transform(text, 'escape').text, JSON.stringify(source).slice(1, -1))
  assert.equal(root.children[1].value, 'Summer\r\nDay')
  for (const scope of ['全部', '节点']) {
    const [hit] = searchJson(text, root, 'Summer', false, scope)
    assert.equal(hit.node, root.children[1])
    assert.equal(text.slice(hit.from, hit.to), 'Summer')
  }
})

test('first duplicate wins over later syntax errors in the same document', () => {
  assert.throws(
    () => formatJson('{\n  "a": 1,\n  "a": 2,\n  "b": [1,]\n}'),
    /重复的键 'a'.*第 3 行，第 6 列/s
  )
  assert.throws(() => formatJson('[{"x":"x","x":1},]'), /重复的键 'x'/)
  assert.throws(() => formatJson('{"x":1,"\\u0078",}'), /重复的键 'x'/)
  assert.throws(() => formatJson('[{"x":"x"},{"x":2},]'), /第 1 行，第 20 列/)
  assert.throws(() => formatJson('[1,] {"x":0,"x":1}'), /第 1 行，第 4 列/)
})
test('Jackson positions for signed NaN and empty documents', () => {
  for (const text of ['-NaN', '+NaN']) assert.throws(() => formatJson(text), /第 1 行，第 2 列/)
  assert.throws(() => formatJson('   '), /第 1 行，第 4 列/)
  assert.throws(() => formatJson(' \r\n  '), /第 2 行，第 3 列/)
})
test('Unicode case insensitive literal search includes dotted and dotless I in all scopes', () => {
  const { text, root } = transform('["İstanbul","Istanbul","ıstanbul","istanbul"]', 'preview')
  for (const scope of ['全部', '文本', '节点']) {
    for (const q of ['istanbul', 'İSTANBUL', 'ıstanbul', 'Istanbul']) {
      assert.equal(searchJson(text, root, q, false, scope).length, 4)
      assert.equal(searchJson(text, root, q, true, scope).length, q === 'İSTANBUL' ? 0 : 1)
    }
  }
  const doc = transform('{"\\u0130.[]":"ı.[]"}', 'preview')
  assert.deepEqual(
    searchJson(doc.text, doc.root, 'i.[]', false, '全部').map((h) => doc.text.slice(h.from, h.to)),
    ['\\u0130.[]', 'ı.[]']
  )
})

test('Jackson diagnostics for leading zero, signed infinity and unfinished string escapes', () => {
  for (const [text, column] of [
    ['{"a":0.}', 8],
    ['[0.]', 4],
    ['0.', 2],
    ['[-0.1e+]', 8],
    ['[0e]', 4],
    ['[10.]', 4],
    ['-INF', 5],
    ['+INF', 5],
    ['[+INF]', 6],
    ['{"a":-INF}', 10],
    ['-Infinityy', 1],
    ['[+Infinityz]', 2],
    ['[-Infi]', 2],
    ['[+I]', 4],
    ['{"u":"abc\\', 11],
    ['"abc\\', 6],
    ['{"u":"abc\\\\\\', 13]
  ])
    assert.throws(() => formatJson(text), new RegExp('第 1 行，第 ' + column + ' 列$'), text)
  assert.throws(() => formatJson('{\r\n"u":"abc\\'), /第 2 行，第 10 列$/)
})

test('numeric error dialogs describe the same offending character or token as Swing', () => {
  assert.throws(
    () => formatJson('{"a":0.}'),
    /Unexpected character \('}' \(code 125\)\) in numeric value: Decimal point not followed by a digit\n第 1 行，第 8 列/
  )
  assert.throws(() => formatJson('[0.1e+]'), /Exponent indicator not followed by a digit\n第 1 行，第 7 列/)
  assert.throws(() => formatJson('[-INF]'), /Non-standard token '-INF'/)
  assert.throws(() => formatJson('+Infinityz'), /Unrecognized token '\+Infinityz'/)
})

test('Jackson points to the start of an incomplete keyword before a digit or quote', () => {
  for (const word of ['true', 'null', 'false']) {
    for (let i = 1; i < word.length; i++) {
      for (const bad of ['0', '"']) {
        const input = '{"a":' + word.slice(0, i) + bad + word.slice(i + 1) + '}'
        assert.throws(() => formatJson(input), /第 1 行，第 6 列$/, input)
      }
    }
  }
  assert.throws(() => formatJson('[true0]'), /第 1 行，第 2 列$/)
  assert.throws(() => formatJson('[true"next"]'), /第 1 行，第 6 列$/)
})
test('invalid escapes point to the offending character, including after a valid escape', () => {
  assert.throws(() => formatJson('{"a":"\\文"}'), /第 1 行，第 8 列$/)
  assert.throws(() => formatJson('[\r\n"\\\\A\\文"]'), /第 2 行，第 6 列$/)
  assert.throws(() => formatJson('{"\\文":0}'), /第 1 行，第 4 列$/)
  assert.equal(formatJson('"\\\\文"'), '"\\\\文"')
})

test('Swing error dialogs identify the malformed keyword and invalid escape code', () => {
  assert.throws(
    () => formatJson('{"a":tru0}'),
    /Unrecognized token 'tru0': was expecting .*第 1 行，第 6 列/s
  )
  assert.throws(() => formatJson('[tr"ue]'), /Unrecognized token 'tr': was expecting/)
  assert.throws(
    () => formatJson('{"a":"\\文"}'),
    /Unrecognized character escape '文' \(code 25991 \/ 0x6587\)/
  )
  assert.throws(() => formatJson('["\\q"]'), /Unrecognized character escape 'q' \(code 113\)/)
})

test('root numbers require a separator and malformed second numbers report Jackson locations', () => {
  for (const [input, reason, line, column] of [
    ['3+', 'Expected space separating root-level values', 1, 2],
    ['1.1+', 'Expected space separating root-level values', 1, 4],
    ['-12e+3-', 'Expected space separating root-level values', 1, 7],
    ['true-', 'No digit following sign', 1, 6],
    ['false-', 'No digit following sign', 1, 7],
    ['null-', 'No digit following sign', 1, 6],
    ['"a"-', 'No digit following sign', 1, 5],
    ['"a"1e+', 'expected a digit for number exponent', 1, 7],
    ['"a"01', 'Leading zeroes not allowed', 1, 5],
    ['"a"0false', 'Expected space separating root-level values', 1, 5],
    ['{}\r\n  -01', 'Leading zeroes not allowed', 2, 5],
    ['[1] -2.5e+3', '只能输入一个 JSON 值', 1, 5],
    ['1 2 3', '只能输入一个 JSON 值', 1, 3]
  ]) {
    assert.throws(
      () => formatJson(input),
      (e) => e.message.includes(reason) && e.message.endsWith('第 ' + line + ' 行，第 ' + column + ' 列'),
      input
    )
  }
})
