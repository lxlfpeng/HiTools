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

test('punctuation stops protecting a URL before surrounding prose and delimiters', () => {
  for (const [source, expected] of [
    [
      '网址:https://example.org,邮箱:hello@example.com。',
      '网址：https://example.org，邮箱：hello@example.com。'
    ],
    ['见(https://example.org/a?q=1&x=2).', '见（https://example.org/a?q=1&x=2）。'],
    [
      '见(https://example.org/wiki/Test_(demo)?id=2),或访问 http://[::1]:8080/a。',
      '见（https://example.org/wiki/Test_(demo)?id=2），或访问 http://[::1]:8080/a。'
    ],
    ['"https://example.org/path",时间:12:30.', '“https://example.org/path”，时间：12:30。'],
    [
      '见 https://example.org:8080/search?q=1,2&lang=中文,然后看:https://example.net!',
      '见 https://example.org:8080/search?q=1,2&lang=中文，然后看：https://example.net！'
    ],
    ['ftp://user@example.org:21/path,完成.', 'ftp://user@example.org:21/path，完成。'],
    ['[www.example.org],a.b+tag@example.com!', '【www.example.org】，a.b+tag@example.com！'],
    ['https://example.org/a(b(c))?q=x[0],结束!', 'https://example.org/a(b(c))?q=x[0]，结束！']
  ])
    assert.equal(processText(source, 4, 1), expected)
  assert.equal(
    processText('网址:https://example.org,邮箱:a@b.com!', 4, 3),
    '网址：https://example.org，邮箱：a@b.com！'
  )
  assert.equal(processText('https://example.org,中文', 4, 1, false, false), 'https：//example。org，中文')
  assert.equal(processText('3.14,www.example.org!', 4, 1, false, true, false), '3。14，www.example.org！')
  assert.equal(processText('a'.repeat(100000) + '.', 4, 1), 'a'.repeat(100000) + '。')
})

test('link protection keeps apostrophes, Unicode and query punctuation inside URLs', () => {
  for (const url of [
    "https://example.org/O'Reilly?q=1,2",
    'https://example.org/files/😃.png?dl=1',
    'https://example.org/search?q=abc|def&text=hello.world',
    'https://example.org/a/👨‍💻?tag=a+b'
  ]) {
    assert.equal(processText('见(' + url + '),结束!', 4, 1), '见（' + url + '），结束！')
    assert.equal(processText(url, 4, 3), url)
  }
  assert.equal(processText("'https://example.org/doc',继续", 4, 1), '‘https://example.org/doc’，继续')
})

test('链接中的单引号与外层引号分别处理', () => {
  for (const url of [
    "https://example.org/dogs'.png?dl=1",
    "https://example.org/?filter='abc'&p=1",
    "https://example.org/artists'/index?q=1,2",
    "https://example.org/?filter='abc'"
  ]) {
    assert.equal(processText('见(' + url + '),结束!', 4, 1), '见（' + url + '），结束！')
    assert.equal(processText(url, 4, 3), url)
  }
  assert.equal(processText("'https://example.org/doc'.", 4, 1), '‘https://example.org/doc’。')
})

test('引号包裹的链接仍可包含内部单引号', () => {
  for (const url of [
    "https://example.org/dogs'.png?dl=1",
    "https://example.org/artists'/index",
    "https://example.org/?filter='abc'&p=1"
  ]) {
    assert.equal(processText("'" + url + "'.", 4, 1), '‘' + url + '’。')
  }
})
