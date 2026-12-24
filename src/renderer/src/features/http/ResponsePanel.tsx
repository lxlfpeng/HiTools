import { useMemo, useState } from 'react'
import { Clock3, HardDrive, LoaderCircle, Send, CircleAlert } from 'lucide-react'
import type { HttpResponse } from '../../../../shared/http'
import { useToolDormant } from '../useDormant'
import { Copy } from '../shared'
import { CodeEditor } from '../code/CodeEditor'
import '../code/code.scss'
import { formatJson } from '../formatJson'

export const statusClass = (code: number) => (code < 300 ? 'success' : code < 400 ? 'warning' : 'error')
function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  return bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1048576).toFixed(1) + ' MiB'
}
function prettyJson(result?: HttpResponse) {
  if (!result?.body || result.truncated || result.bytes > 256 * 1024) return
  if (
    !/^\s*[[{]/.test(result.body) &&
    !result.headers.some(([k, v]) => k === 'content-type' && /json/i.test(v))
  )
    return
  try {
    const pretty = formatJson(result.body, 2)
    if (pretty.length <= 2 * 1024 * 1024) return pretty
  } catch {
    /* Keep non-JSON and duplicate keys in their original form. */
  }
}

interface Props {
  result?: HttpResponse
  busy: boolean
  error: string
  shortcut: string
}

export function ResponsePanel(props: Props) {
  const [tab, select] = useState(0)
  const dormant = useToolDormant('http')
  return dormant ? null : <ResponseView {...props} tab={tab} select={select} />
}

function ResponseView({
  result,
  busy,
  error,
  shortcut,
  tab,
  select
}: Props & { tab: number; select: (index: number) => void }) {
  const pretty = useMemo(() => prettyJson(result), [result])
  const text =
    tab === 1
      ? result?.headers.map(([k, v]) => k + ': ' + v).join('\n')
      : tab === 0 && pretty
        ? pretty
        : result?.body
  return (
    <section className="http-pane http-response" aria-label="响应">
      <div className="http-bar">
        <div role="tablist" aria-label="响应内容">
          {['响应体', '响应头', ...(pretty ? ['原文'] : [])].map((name, i) => (
            <button
              key={name}
              role="tab"
              aria-selected={tab === i}
              disabled={!result && i !== 0}
              onClick={() => select(i)}
            >
              {name}
              {result && i === 1 && <small>{result.headers.length}</small>}
            </button>
          ))}
        </div>
        {result && (
          <div className="http-metrics" role="status">
            <b className={statusClass(result.status)}>
              {result.status} {result.statusText}
            </b>
            <span title="总耗时">
              <Clock3 size={14} />
              {result.elapsed} ms
            </span>
            <span title="已读取的响应体大小">
              <HardDrive size={14} />
              {size(result.bytes)}
              {result.truncated && '+'}
            </span>
            <Copy value={text ?? ''} />
          </div>
        )}
      </div>
      {!result ? (
        <div className="http-message" role="status">
          {busy ? (
            <>
              <LoaderCircle className="spinning" size={26} />
              正在等待响应…
            </>
          ) : error ? (
            <>
              <CircleAlert size={26} className="error" />
              <span className="error">{error}</span>
            </>
          ) : (
            <>
              <Send size={29} />
              <strong>等待发送请求</strong>
              <span>
                输入接口地址，点击发送或按 <kbd>{shortcut}</kbd>
              </span>
            </>
          )}
        </div>
      ) : tab === 1 ? (
        <div className="http-headers">
          {result.headers.map(([k, v], i) => (
            <div key={i}>
              <b>{k}</b>
              <span>{v}</span>
            </div>
          ))}
        </div>
      ) : (
        <>
          {result.truncated && <div className="http-warning">响应超过 2 MiB，仅保留前 2 MiB 内容。</div>}
          {text == null ? (
            <div className="http-message">二进制响应，无法预览文本</div>
          ) : !text ? (
            <div className="http-message">响应体为空</div>
          ) : tab === 0 && pretty ? (
            <CodeEditor value={pretty} label="JSON 响应" language="JSON" indent={2} wrap />
          ) : (
            <textarea spellCheck={false} readOnly aria-label="响应原文" value={text} />
          )}
        </>
      )}
    </section>
  )
}
