import test from 'node:test'
import assert from 'node:assert/strict'
import { formatCode } from '../src/renderer/src/features/code/format.ts'
import { fileLanguage } from '../src/renderer/src/features/code/languages.ts'

test('format web fragments and literals without executing JavaScript', async () => {
  const html = await formatCode('HTML', '<article><h1>中文</h1><pre>a  b</pre><p>1 &amp; 2</p></article>', 2)
  assert.ok(html.startsWith('<article>\n  <h1>中文</h1>'))
  assert.ok(html.includes('<pre>a  b</pre>') && html.includes('1 &amp; 2'))
  const js = await formatCode('JavaScript', "function f(){throw new Error('x;{y}');}f();const m=/[{}]/g;", 4)
  assert.ok(js.includes("\n    throw new Error('x;{y}');\n}"))
  assert.ok(js.includes('const m = /[{}]/g;'))
  assert.equal(await formatCode('JavaScript', js, 4), js)
  assert.ok(
    formatCode('CSS', 'a::after{content:";{}";color:red;}', 2).includes('\n  content: ";{}";\n  color: red;')
  )
  assert.equal(fileLanguage('TEST.YML'), 'YAML')
  assert.equal(fileLanguage('test.cjs'), 'JavaScript')
  assert.equal(fileLanguage('icon.svg'), 'XML')
  assert.equal(fileLanguage('unknown.txt'), undefined)
})

test('SQL keyword case leaves literals, comments and parameters alone', () => {
  const sql =
    "select id,'from; where' as label from users -- active\nwhere id=:userId and age>=? order by name desc"
  const output = formatCode('SQL', sql, 2, true)
  for (const part of [
    'SELECT\n  id,',
    "'from; where' AS label",
    'users -- active\nWHERE',
    'id = :userId',
    'age >= ?',
    'name DESC'
  ])
    assert.ok(output.includes(part), output)
  const quoted = formatCode('SQL', 'select [from], `select` from users where name=@name', 2, true)
  assert.ok(quoted.includes('[from],') && quoted.includes('`select`') && quoted.includes('name = @name'))
  assert.ok(formatCode('SQL', sql, 4).startsWith('select\n    id,'))
})

test('XML preserves mixed content, CDATA and explicit whitespace', () => {
  const xml =
    '<root><p>Hi <b>Bob</b>!</p><raw><![CDATA[a<b]]></raw><keep xml:space="preserve"><i/> <b/></keep></root>'
  const output = formatCode('XML', xml, 4)
  assert.ok(
    output.includes(
      '\n    <p>Hi <b>Bob</b>!</p>\n    <raw><![CDATA[a<b]]></raw>\n    <keep xml:space="preserve"><i/> <b/></keep>'
    )
  )
  assert.equal(formatCode('XML', output, 4), output)
  assert.throws(() => formatCode('XML', '<a>\n</b>', 2), /第 2 行/)
  assert.throws(() => formatCode('XML', '<!DOCTYPE a><a/>', 2), /DOCTYPE/)
})

test('YAML keeps comments, documents, aliases and numeric spelling', () => {
  const yaml = "# config\nbase: &base\n    enabled: 'yes' # flag\ncopy: *base\n---\nitems:\n- a\n- b\n"
  const result = formatCode('YAML', yaml, 2)
  assert.equal(
    result,
    "# config\nbase: &base\n  enabled: 'yes' # flag\ncopy: *base\n---\nitems:\n  - a\n  - b\n"
  )
  assert.equal(formatCode('YAML', result, 2), result)
  assert.equal(formatCode('YAML', 'data: [a,b] # keep', 2), 'data: [a, b] # keep\n')
  assert.equal(
    formatCode('YAML', 'user: {id: 9007199254740993, roles: [a, b]}', 4),
    'user:\n    id: 9007199254740993\n    roles:\n        - a\n        - b\n'
  )
  assert.throws(() => formatCode('YAML', 'bad: [x,\n', 2), /行/)
})

for (const language of ['JavaScript', 'HTML']) {
  test(
    language + ' keeps a line break after return semantically distinct from returning an object',
    async () => {
      const script = 'function f(){return\n{a:1}}\nfunction g(){return {a:1}}'
      const source = language === 'HTML' ? '<script type="module">' + script + '</script>' : script
      const output = await formatCode(language, source, 2)
      const code = language === 'HTML' ? output.match(/<script[^>]*>([\s\S]+)<\/script>/)[1] : output
      // Inspect syntax without executing the input.
      const { default: ts } = await import('typescript')
      const tree = ts.createSourceFile('example.js', code, ts.ScriptTarget.Latest)
      const [f, g] = tree.statements
      assert.ok(ts.isReturnStatement(f.body.statements[0]))
      assert.ok(!f.body.statements[0].expression, 'formatter attached an expression to a bare return')
      assert.ok(ts.isObjectLiteralExpression(g.body.statements[0].expression))
      assert.equal(await formatCode(language, output, 2), output)
    }
  )
}
