import type { HttpRequest } from '../../../../shared/http.ts'

export interface Row {
  name: string
  value: string
  enabled: boolean
  original?: string
}
export const emptyRow = (): Row => ({ name: '', value: '', enabled: true })

export function blankRequest() {
  return {
    url: '',
    method: 'GET' as HttpRequest['method'],
    query: [] as Row[],
    headers: [] as Row[],
    kind: '无' as '无' | 'JSON' | '文本' | '表单',
    text: '',
    form: [] as Row[],
    auth: '无' as '无' | 'Bearer Token' | 'Basic Auth',
    token: '',
    user: '',
    password: '',
    timeout: 30
  }
}
export type Draft = ReturnType<typeof blankRequest>
export const hasBody = (method: Draft['method']) => !['GET', 'HEAD'].includes(method)
export const active = (row: Row) => row.enabled && !!(row.name || row.value)

export function parseQuery(url: string) {
  const base = url.split('#', 1)[0]
  const index = base.indexOf('?')
  if (index < 0) return []
  return base
    .slice(index + 1)
    .split('&')
    .filter(Boolean)
    .map((original) => {
      const [name, value] = new URLSearchParams('?' + original).entries().next().value!
      return { name, value, original, enabled: true }
    })
}

// Keep untouched query components byte-for-byte, including flags, %20 and repeated keys.
export function withQuery(url: string, rows: Row[]) {
  const hash = url.indexOf('#')
  const base = (hash === -1 ? url : url.slice(0, hash)).split('?', 1)[0]
  const query = rows
    .filter((r) => r.enabled && (r.original || active(r)))
    .map((r) => r.original ?? new URLSearchParams([[r.name, r.value]]).toString())
    .join('&')
  return base + (query ? '?' + query : '') + (hash === -1 ? '' : url.slice(hash))
}

// Keep only the inputs used by this request, without changing the editor draft.
export function historyDraft(draft: Draft): Draft {
  const kind = hasBody(draft.method) ? draft.kind : '无'
  return {
    ...draft,
    // Fragments are local to the client and may contain OAuth tokens.
    url: draft.url.trim().split('#', 1)[0],
    kind,
    headers: draft.headers.filter(active),
    query: draft.query.filter((row) => row.enabled),
    form: kind === '表单' ? draft.form.filter(active) : [],
    text: kind === '文本' || kind === 'JSON' ? draft.text : '',
    token: draft.auth === 'Bearer Token' ? draft.token : '',
    user: draft.auth === 'Basic Auth' ? draft.user : '',
    password: draft.auth === 'Basic Auth' ? draft.password : ''
  }
}

export function buildRequest(draft: Draft): HttpRequest {
  const { url, method, timeout, kind, text, auth } = draft
  const headers: HttpRequest['headers'] = draft.headers.filter(active).map((r) => [r.name.trim(), r.value])
  if (headers.some(([name]) => !name)) throw Error('请填写请求头名称')
  const has = (key: string) => headers.some(([name]) => name.toLowerCase() === key)
  if (auth !== '无') {
    if (has('authorization')) throw Error('已启用鉴权，请移除重复的 Authorization 请求头')
    if (auth === 'Bearer Token') {
      if (!draft.token.trim()) throw Error('请填写 Bearer Token')
      headers.push(['Authorization', 'Bearer ' + draft.token.trim()])
    } else {
      if (!draft.user || draft.user.includes(':')) throw Error('请填写不含冒号的用户名')
      const bytes = new TextEncoder().encode(draft.user + ':' + draft.password)
      let encoded = ''
      for (const byte of bytes) encoded += String.fromCharCode(byte)
      headers.push(['Authorization', 'Basic ' + btoa(encoded)])
    }
  }
  let body: string | undefined
  if (hasBody(method) && kind !== '无') {
    if (kind === 'JSON') {
      try {
        JSON.parse(text)
      } catch {
        throw Error('JSON 请求体格式有误。要直接发送原文，请选择「文本」')
      }
    }
    const type = {
      JSON: 'application/json',
      文本: 'text/plain; charset=utf-8',
      表单: 'application/x-www-form-urlencoded'
    }
    if (!has('content-type')) headers.push(['Content-Type', type[kind]])
    body =
      kind === '表单'
        ? new URLSearchParams(draft.form.filter(active).map((r) => [r.name, r.value])).toString()
        : text
  }
  return { url: url.trim(), method, headers, body, timeout }
}
