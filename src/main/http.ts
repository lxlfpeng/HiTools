import { methods, type HttpRequest, type HttpResponse } from '../shared/http.ts'

const maxBody = 2 * 1024 * 1024
const managed = new Set([
  'connection',
  'transfer-encoding',
  'content-length',
  'host',
  'upgrade',
  'expect',
  'keep-alive',
  'trailer',
  'te'
])

function prepare(input: HttpRequest) {
  if (!input || !methods.includes(input.method)) throw Error('不支持该请求方法')
  if (typeof input.url !== 'string' || !/^https?:\/\//i.test(input.url) || !URL.canParse(input.url))
    throw Error('请输入完整的 HTTP 或 HTTPS 地址')
  if (input.url.length > 32768) throw Error('请求地址过长')
  const url = new URL(input.url)
  if (url.username || url.password) throw Error('请移除地址中的账号密码，改用「鉴权」')
  if (!Number.isInteger(input.timeout) || input.timeout < 1 || input.timeout > 120)
    throw Error('超时时间应为 1 到 120 秒的整数')
  if (input.body !== undefined) {
    if (input.method === 'GET' || input.method === 'HEAD') throw Error('该方法不支持请求体')
    if (typeof input.body !== 'string' || Buffer.byteLength(input.body) > maxBody)
      throw Error('请求体不能超过 2 MiB')
  }
  if (!Array.isArray(input.headers) || input.headers.length > 200) throw Error('最多支持 200 个请求头')
  const headers = new Headers()
  let length = 0
  for (const pair of input.headers) {
    if (!Array.isArray(pair) || pair.length !== 2) throw Error('请求头格式错误')
    const [name, value] = pair
    if (typeof name !== 'string' || typeof value !== 'string' || /[\r\n]/.test(value))
      throw Error('请求头名称或值无效')
    if (managed.has(name.toLowerCase())) throw Error(name + ' 由客户端自动管理，请移除该请求头')
    length += name.length + value.length
    if (length > 65536) throw Error('请求头过长')
    try {
      headers.append(name, value)
    } catch {
      throw Error('请求头格式无效，请检查名称和字符编码')
    }
  }
  return { url, headers }
}

async function readBody(response: Response) {
  const reader = response.body?.getReader()
  const parts: Uint8Array[] = []
  let bytes = 0
  let truncated = false
  if (reader) {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = value.subarray(0, maxBody - bytes)
      parts.push(chunk)
      bytes += chunk.length
      if (chunk.length < value.length) {
        truncated = true
        await reader.cancel()
        break
      }
    }
  }
  const type = response.headers.get('content-type') ?? ''
  const data = Buffer.concat(parts, bytes)
  const binary =
    bytes > 0 &&
    (/^(?:image\/(?!svg)|video\/|audio\/|application\/(?:octet-stream|pdf|zip))/i.test(type) ||
      (data.includes(0) && !/utf-16/i.test(type)))
  const charset = /charset\s*=\s*["']?([^\s;"']+)/i.exec(type)?.[1]
  let body: string | null = null
  if (!binary) {
    try {
      body = new TextDecoder(charset).decode(data)
    } catch {
      body = data.toString('utf8')
    }
  }
  return { bytes, truncated, body }
}

export async function sendHttp(input: HttpRequest, cancel: AbortSignal): Promise<HttpResponse> {
  const { url, headers } = prepare(input)
  const timeout = AbortSignal.timeout(input.timeout * 1000)
  const signal = AbortSignal.any([cancel, timeout])
  const start = performance.now()
  try {
    // Return redirects to the tester. Never replay custom headers or a body at another origin.
    const response = await fetch(url, {
      method: input.method,
      headers,
      body: input.body,
      signal,
      redirect: 'manual'
    })
    const result = await readBody(response)
    return {
      ...result,
      status: response.status,
      statusText: response.statusText,
      headers: Array.from(response.headers.entries()),
      elapsed: Math.round(performance.now() - start)
    }
  } catch (error) {
    if (cancel.aborted) throw Error('请求已取消')
    if (timeout.aborted) throw Error('请求超时（' + input.timeout + ' 秒）')
    const cause = error instanceof Error ? error.cause : null
    const code = cause && typeof cause === 'object' && 'code' in cause ? String(cause.code) : ''
    throw Error('连接失败，请检查地址、网络和证书' + (code ? '（' + code + '）' : ''))
  }
}
