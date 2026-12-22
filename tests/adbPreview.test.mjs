import assert from 'node:assert/strict'
import test from 'node:test'
import { formatPreview } from '../src/renderer/src/features/adb/formatPreview.ts'
import { previewFormat } from '../src/renderer/src/features/adb/previewKind.ts'

test('preview keeps inline XML text exact without suppressing structural indentation', () => {
  for (const item of [
    '<string name="price"><b>￥</b><i>8</i></string>',
    '<p><b>Hello</b><i>!</i></p>',
    '<x><b>first</b><i>second</i></x>',
    '<item><label/>\u00a0<value/></item>',
    '<item><label/>　<value/></item>',
    '<v xml:space="&#112;reserve"><child/>   <child/></v>',
    '<note>前缀<b>强调</b>后缀</note>',
    '<x><![CDATA[<!DOCTYPE html>]]><y/></x>'
  ]) {
    const input = '<root>' + item + '</root>'
    assert.equal(formatPreview(input, 'XML'), '<root>\n  ' + item + '\n</root>')
  }
  assert.equal(formatPreview('<root><a/><b/></root>', 'XML'), '<root>\n  <a/>\n  <b/>\n</root>')
  assert.equal(
    formatPreview('<root><a>1</a><b>2</b></root>', 'XML'),
    '<root>\n  <a>1</a>\n  <b>2</b>\n</root>'
  )
})
test('preview separates declarations from literal XML text and validates XML', () => {
  assert.throws(() => formatPreview('<!DOCTYPE a><a/>', 'XML'), /DOCTYPE/)
  assert.throws(() => formatPreview('<r x="1" x="2"/>', 'XML'), /XML 格式有误/)
  assert.throws(() => formatPreview('<a/><b/>', 'XML'), /XML 格式有误/)
  assert.throws(() => formatPreview('<r>'.repeat(129) + '</r>'.repeat(129), 'XML'), /嵌套/)
  assert.equal(formatPreview('<!-- <!DOCTYPE html> --><root/>', 'XML'), '<!-- <!DOCTYPE html> -->\n<root/>')
})
test('file format recognition rejects logs and HTML including unnamed text', () => {
  for (const raw of [
    '[2026-05-01 11:01] INFO',
    '[12:34:56] [INFO]',
    '<html><body>hi</body></html>',
    '<!DOCTYPE html><html/>',
    '<!-- title --><HTML/>'
  ]) {
    assert.equal(previewFormat('readme.txt', raw), undefined)
  }
  assert.equal(previewFormat('settings', '\uFEFF {"a":1}'), 'JSON')
  assert.equal(previewFormat('dump.txt', '<?xml version="1.0"?><hierarchy/>'), 'XML')
  assert.equal(previewFormat('a.JSON', '{'), 'JSON')
  assert.equal(previewFormat('a.XML', '<a>'), 'XML')
})
test('preview distinguishes invalid JSON, duplicate keys, excess nesting and oversized output', () => {
  assert.throws(() => formatPreview('{"x":}', 'JSON'), /格式有误.*第 1 行/)
  assert.throws(() => formatPreview('{"x":1,"x":2}', 'JSON'), /重复的键/)
  assert.throws(() => formatPreview('['.repeat(256) + '0' + ']'.repeat(256), 'JSON'), /嵌套.*255/)
  const wide = '{"id":1,"children":'.repeat(160) + '[' + '0,'.repeat(35000) + '1]' + '}'.repeat(160)
  assert.throws(() => formatPreview(wide, 'JSON'), /过大/)
  assert.equal(
    formatPreview('{"id":9007199254740993,"n":-0}', 'JSON'),
    '{\n  "id": 9007199254740993,\n  "n": -0\n}'
  )
})

test('ADB preview uses code tool extensions before sniffing document content', () => {
  for (const [path, language] of Object.entries({
    'site.HTM': 'HTML',
    'page.html': 'HTML',
    'app.js': 'JavaScript',
    'app.mjs': 'JavaScript',
    'app.cjs': 'JavaScript',
    'theme.css': 'CSS',
    'a.SQL': 'SQL',
    'values.yaml': 'YAML',
    'values.yml': 'YAML',
    'icon.svg': 'XML'
  }))
    assert.equal(previewFormat(path, '{}'), language, path)
})
test('only complete JSON and XML documents in logs are recognized', () => {
  assert.equal(previewFormat('data.log', '\uFEFF {"x":1} '), 'JSON')
  assert.equal(previewFormat('data.LOG', '[1,2]'), 'JSON')
  assert.equal(previewFormat('dump.log', '<?xml version="1.0"?><root><item/></root><!-- end -->'), 'XML')
  for (const raw of [
    '[INFO] [1]',
    '{"a":1}\n{"a":2}',
    '12:30 <r/>',
    '<x/><y/>',
    '<x><y></x>',
    '<html/>',
    '<r/> trailing',
    '<!DOCTYPE x><x/>',
    '[1]' + ' '.repeat(100000)
  ])
    assert.equal(previewFormat('sample.log', raw), undefined)
})
