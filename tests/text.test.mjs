import test from 'node:test'
import assert from 'node:assert/strict'
import { processText } from '../src/renderer/src/features/textOps.ts'
test('text codecs round trip UTF-8, escapes, spaces and plus signs', () => {
  const text = '中+ 文 😀\n"Hello"'
  for (let i = 0; i < 4; i++) assert.equal(processText(processText(text, 0, i), 0, i, true), text)
  assert.equal(processText('a+b%20c', 0, 1, true), 'a+b c')
})
test('line, naming and punctuation conversion', () => {
  assert.equal(processText('a\nb\na\n', 1, 0), 'a\nb\n')
  assert.equal(processText('JSONData-ID', 3, 2), 'json_data_id')
  assert.equal(processText('12:20, https://example.org', 4, 1), '12:20， https://example.org')
})
