import { numericDate, timeStatus } from './jwtTime'
import { useState, useEffect, useMemo, useRef } from 'react'
import { transform, serialize } from './formatJson'
import { Copy, Tabs, useCommand } from './shared'
import { createEditor } from './json-ui/editor'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

const headerNames: Record<string, string> = {
  alg: '签名算法',
  typ: '令牌类型',
  kid: '密钥标识',
  cty: '内容类型',
  crit: '关键扩展参数',
  jku: '密钥集地址',
  x5c: '证书链'
}
const claimNames: Record<string, string> = {
  iss: '签发者',
  aud: '接收方',
  sub: '主体',
  jti: '令牌标识',
  iat: '签发时间（秒）',
  nbf: '生效时间（秒）',
  exp: '过期时间（秒）'
}
function decode(value: string) {
  if (!/^[\w-]+$/.test(value)) throw Error()
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
}
function object(value: string, label: string) {
  let raw
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(decode(value))
  } catch {
    throw Error(label + ' 无法解码，请检查 Base64URL 和 UTF-8 格式')
  }
  let doc
  try {
    doc = transform(raw, 'format')
  } catch {
    throw Error(label + ' JSON 格式错误或包含重复键')
  }
  if (doc.root?.kind !== 'object') throw Error(label + ' 必须是 JSON 对象')
  const meanings = label === 'Header' ? headerNames : claimNames
  return {
    text: doc.text,
    fields: doc.root.children.map((n) => [
      label,
      n.key,
      Object.hasOwn(meanings, n.key) ? meanings[n.key] : '自定义字段',
      serialize(n)
    ]),
    data: JSON.parse(doc.text)
  }
}
function parse(input: string) {
  const parts = input
    .trim()
    .replace(/^(?:Authorization\s*:\s*)?Bearer\s+/i, '')
    .split('.')
  if (parts.length === 5) throw Error('暂不支持五段式加密令牌（JWE）')
  if (parts.length !== 3) throw Error('请输入由两个点分隔的三段式 JWT')
  const header = object(parts[0], 'Header'),
    payload = object(parts[1], 'Payload'),
    signature = parts[2]
  const alg = header.data.alg
  let status
  if (typeof alg !== 'string' || !alg.trim()) status = '缺少有效的 alg · 未验签'
  else if (alg === 'none') status = signature ? '签名与 alg 冲突 · 未验签' : '无签名（alg = none）'
  else
    try {
      status = decode(signature).length + ' 字节 · 未验签'
    } catch {
      status = '签名段格式异常 · 未验签'
    }
  const times = Object.fromEntries(
    ['iat', 'nbf', 'exp'].map((key) => [key, numericDate(payload.fields.find((row) => row[1] === key)?.[3])])
  )
  return { header, payload, signature, status, times }
}
function Decoded({ title, text }: { title: string; text: string }) {
  const pane = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = createEditor(pane.current!, text, () => {}, [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.lineWrapping
    ])
    return () => view.destroy()
  }, [text])
  return (
    <div className="flat-column">
      <div className="flat-row">
        <b>{title}</b>
        <div className="space" />
        <Copy value={text} />
      </div>
      <div className="syntax-pane" ref={pane} />
    </div>
  )
}
export default function Jwt() {
  const [input, set] = useState('')
  const [source, update] = useState('')
  const [mode, select] = useState(0)
  const [now, tick] = useState(Date.now())
  const field = useRef<HTMLTextAreaElement>(null)
  const parsed = useMemo(() => {
    try {
      return { token: source.trim() ? parse(source) : undefined }
    } catch (error) {
      return { error: (error as Error).message }
    }
  }, [source])
  const parsing = input !== source
  const { token, error } = parsing ? { token: undefined, error: undefined } : parsed

  useEffect(() => {
    const id = setTimeout(() => update(input), 150)
    return () => clearTimeout(id)
  }, [input])
  useEffect(() => {
    if (token) {
      tick(Date.now())
      const id = setInterval(() => tick(Date.now()), 1000)
      return () => clearInterval(id)
    }
  }, [token])
  function replace(value: string) {
    set(value)
    update('')
    field.current?.focus()
  }
  useCommand('jwt', (cmd) => {
    if (cmd === 'clear') replace('')
  })
  const message =
    parsing && input
      ? '正在解析…'
      : error ||
        (token ? timeStatus(token.times, now) : '粘贴 JWT、Bearer 令牌或 Authorization 请求头即可解析')
  return (
    <div className="flat-page jwt">
      <div className="flat-row">
        <b>JWT 令牌</b>
        <small className="muted space">仅在本机解析 · 不保存历史</small>
        <button onClick={async () => replace(await window.desktop.pasteText())}>粘贴</button>
        <button disabled={!input} onClick={() => replace('')}>
          清空
        </button>
      </div>
      <textarea
        ref={field}
        aria-label="输入"
        value={input}
        onChange={(e) => set(e.target.value)}
        spellCheck={false}
      />
      <div className="flat-row muted">
        <b
          className={
            'space ' +
            (error || /异常|已过期/.test(message) ? 'error' : message.startsWith('未过期') ? 'success' : '')
          }
        >
          {message}
        </b>
        <small>北京时间 · 仅检查时间，不验证签名</small>
      </div>
      <div className="jwt-times">
        {['iat', 'nbf', 'exp'].map((key, i) => (
          <div className="tone" key={key}>
            <small className="muted">
              {['签发时间', '生效时间', '过期时间'][i]}　{key}
            </small>
            <b>{token?.times[key].display ?? '—'}</b>
          </div>
        ))}
      </div>
      <Tabs items={['解析结果', '字段说明']} index={mode} select={select} />
      {mode ? (
        <div className="node-table space">
          <table style={{ width: '100%' }}>
            <thead>
              <tr>
                {['位置', '字段', '含义', '原始值'].map((s) => (
                  <th key={s}>{s}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {token &&
                [...token.header.fields, ...token.payload.fields].map((row, i) => (
                  <tr key={i}>
                    {row.map((cell, j) => (
                      <td key={j} title={cell}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="jwt-body">
          <Decoded title="Header · 头部" text={token?.header.text ?? ''} />
          <Decoded title="Payload · 载荷" text={token?.payload.text ?? ''} />
        </div>
      )}
      <div className="flat-row">
        <b>Signature · 签名</b>
        <input aria-label="签名" type="text" readOnly value={token?.signature ?? ''} />
        <span className="warning">{token?.status ?? '未验签'}</span>
        <Copy value={token?.signature ?? ''} />
      </div>
    </div>
  )
}
