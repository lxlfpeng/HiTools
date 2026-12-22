import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { sendHttp } from '../src/main/http.ts'
import {
  blankRequest,
  buildRequest,
  historyDraft,
  parseQuery,
  withQuery
} from '../src/renderer/src/features/http/request.ts'

const field = (name, value, enabled = true) => ({ name, value, enabled })
const request = (url, opts = {}) =>
  sendHttp({ url, method: 'GET', timeout: 5, headers: [], ...opts }, new AbortController().signal)
async function serve(t, handler) {
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return 'http://127.0.0.1:' + server.address().port
}

test('修改查询参数时保留重复键、原始编码、无值标志和片段', () => {
  const url = 'https://example.test/a?q=a%20b&q=%2b&flag#?fragment'
  const rows = parseQuery(url)
  assert.deepEqual(
    rows.map((r) => [r.name, r.value]),
    [
      ['q', 'a b'],
      ['q', '+'],
      ['flag', '']
    ]
  )
  assert.equal(withQuery(url, rows), url)
  rows[1].enabled = false
  assert.equal(
    withQuery(url, [...rows, field('查', 'a& b')]),
    'https://example.test/a?q=a%20b&flag&%E6%9F%A5=a%26+b#?fragment'
  )
  assert.equal(withQuery(url, []), 'https://example.test/a#?fragment')
})
test('表单、Basic、跳过禁用行，覆盖默认 Content-Type', () => {
  const draft = {
    ...blankRequest(),
    method: 'PUT',
    auth: 'Basic Auth',
    user: '用户',
    password: 'p:a',
    kind: '表单',
    form: [field('a', 'b c'), field('a', '&'), field('skip', '1', false)],
    headers: [field('content-Type', 'custom'), field('X-Skip', '1', false)]
  }
  const built = buildRequest(draft)
  assert.equal(built.body, 'a=b+c&a=%26')
  assert.deepEqual(built.headers, [
    ['content-Type', 'custom'],
    ['Authorization', 'Basic ' + Buffer.from('用户:p:a').toString('base64')]
  ])
  assert.equal(buildRequest({ ...draft, method: 'HEAD' }).body, undefined)
  assert.throws(() => buildRequest({ ...draft, headers: [field('authorization', 'x')] }), /重复/)
  assert.throws(() => buildRequest({ ...draft, kind: 'JSON', text: '{' }), /JSON/)
})
test('主进程拒绝无效地址、请求方法、超时、请求头和超大请求体', async () => {
  const url = 'http://127.0.0.1'
  await assert.rejects(request('file:///example'), /地址/)
  await assert.rejects(request('https://user:pass@example.test'), /账号密码/)
  for (const [opts, pattern] of [
    [{ method: 'BAD' }, /方法/],
    [{ timeout: -1 }, /超时/],
    [{ body: 'x' }, /请求体/],
    [{ headers: [['X-Name', 'a\nb']] }, /请求头/],
    [{ headers: [['Content-Length', '123']] }, /自动管理/],
    [{ method: 'POST', body: '你'.repeat(1024 * 1024) }, /2 MiB/]
  ])
    await assert.rejects(request(url, opts), pattern)
})
test('不自动跳转，保留响应头和错误正文，按解压后的字节计数', async (t) => {
  const seen = []
  const value = '{"message":"未找到"}'
  const origin = await serve(t, (req, res) => {
    seen.push(req.url)
    if (req.url === '/start') return res.writeHead(302, { Location: '/next' }).end()
    res.writeHead(404, {
      'content-type': 'application/json',
      'content-encoding': 'gzip',
      'set-cookie': ['a=b', 'c=d']
    })
    res.end(gzipSync(value))
  })
  const first = await request(origin + '/start')
  assert.equal(first.status, 302)
  assert.ok(first.headers.some(([name, v]) => name === 'location' && v === '/next'))
  assert.deepEqual(seen, ['/start'])
  const second = await request(origin + '/404')
  assert.equal(second.status, 404)
  assert.equal(second.body, value)
  assert.equal(second.bytes, Buffer.byteLength(value))
  assert.equal(second.truncated, false)
  assert.equal(second.headers.filter(([name]) => name === 'set-cookie').length, 2)
  assert.ok(second.elapsed >= 0)
})
test('空响应、二进制响应和超长响应', async (t) => {
  const origin = await serve(t, (req, res) => {
    if (req.url === '/empty') return res.writeHead(204).end()
    if (req.url === '/binary') return res.end(Buffer.from([1, 0, 2]))
    res.end('x'.repeat(2 * 1024 * 1024 + 1))
  })
  assert.equal((await request(origin + '/empty')).body, '')
  assert.equal((await request(origin + '/binary')).body, null)
  const result = await request(origin + '/long')
  assert.equal(result.truncated, true)
  assert.equal(result.body.length, 2 * 1024 * 1024)
})
test('读取响应流时可取消，不保留未完成的响应', async (t) => {
  const controller = new AbortController()
  const origin = await serve(t, (_req, res) => {
    res.write('part')
    setTimeout(() => controller.abort(), 60)
  })
  await assert.rejects(sendHttp({ ...blankRequest(), url: origin }, controller.signal), /已取消/)
})

test('HTTP 历史只保留启用的鉴权、表单字段和请求体，不修改草稿', () => {
  const draft = {
    ...blankRequest(),
    method: 'POST',
    kind: '表单',
    auth: 'Basic Auth',
    token: 'hidden-token',
    user: 'me',
    password: 'active',
    text: 'hidden-text',
    query: [field('secret', 'hidden-query', false)],
    headers: [field('secret', 'hidden-header', false)],
    form: [field('a', '1'), field('b', 'hidden-form', false)]
  }
  const snapshot = historyDraft(draft)
  assert.deepEqual(buildRequest(snapshot), buildRequest(draft))
  assert.doesNotMatch(JSON.stringify(snapshot), /hidden-/)
  assert.equal(draft.form.length, 2)
  assert.equal(draft.token, 'hidden-token')
  const next = historyDraft({ ...draft, method: 'HEAD', auth: 'Bearer Token' })
  assert.equal(next.token, draft.token)
  assert.deepEqual([next.user, next.password, next.text, next.form], ['', '', '', []])
})

test('历史剔除未发送的片段，保留编码井号和当前草稿', async (t) => {
  let received
  const origin = await serve(t, (req, res) => {
    received = req.url
    res.end('ok')
  })
  const target = origin + '/public?tag=a%23b&flag'
  const url = target + '#access_token=hidden'
  const draft = { ...blankRequest(), url, query: parseQuery(url) }
  await request(url)
  assert.equal(received, '/public?tag=a%23b&flag')
  assert.equal(historyDraft(draft).url, target)
  assert.equal(draft.url, url)
})
