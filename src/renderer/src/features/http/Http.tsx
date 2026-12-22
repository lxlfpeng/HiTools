import { useState, useRef } from 'react'
import { Eraser, History, Send, Square, Trash2 } from 'lucide-react'
import { methods, type HttpResponse } from '../../../../shared/http'
import { FlatDialog } from '../../components/FlatDialog'
import { Split } from '../../components/widgets'
import { useCommand } from '../shared'
import { blankRequest, buildRequest, historyDraft, parseQuery, type Draft } from './request'
import { RequestPanel } from './RequestPanel'
import { ResponsePanel, statusClass } from './ResponsePanel'
import './http.scss'

const shortcut = (window.desktop.platform === 'darwin' ? '⌘' : 'Ctrl') + ' Enter'
type Entry = { draft: Draft; time: string; status: number }

export default function Http() {
  const [draft, setDraft] = useState(blankRequest)
  const [history, setHistory] = useState<Entry[]>([])
  const [open, showHistory] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<HttpResponse>()
  const address = useRef<HTMLInputElement>(null)
  const [revision, resetPanel] = useState(0)
  function change(data: Partial<Draft>) {
    setDraft((prev) => ({ ...prev, ...data }))
    setResult(undefined)
    setError('')
  }
  function load(next: Draft) {
    change(next)
    resetPanel((i) => i + 1)
    showHistory(false)
    requestAnimationFrame(() => address.current?.focus())
  }
  useCommand('http', (cmd) => {
    if (cmd === 'clear' && !busy && !open) load(blankRequest())
  })
  async function send() {
    if (busy || open) return
    setResult(undefined)
    setError('')
    if (!draft.url.trim()) {
      setError('请输入接口地址')
      address.current?.focus()
      return
    }
    try {
      const input = buildRequest(draft)
      setBusy(true)
      const response = await window.desktop.http.send(input)
      if ('error' in response) setError(response.error)
      else {
        setResult(response)
        const entry = {
          draft: historyDraft(draft),
          status: response.status,
          time: new Date().toLocaleTimeString('zh-CN', { hour12: false })
        }
        setHistory((old) => [entry, ...old.slice(0, 19)])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法发送请求')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div
      className="flat-page http-page"
      spellCheck={false}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.repeat || busy || open) return
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || e.target === address.current)) {
          e.preventDefault()
          void send()
        }
      }}
    >
      <div className="http-top">
        <div className="http-address">
          <select
            aria-label="请求方法"
            disabled={busy}
            data-method={draft.method}
            value={draft.method}
            onChange={(e) => change({ method: e.target.value as Draft['method'] })}
          >
            {methods.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <input
            ref={address}
            readOnly={busy}
            value={draft.url}
            aria-label="接口地址"
            autoComplete="off"
            placeholder="输入接口地址，如 https://api.example.com/users"
            onChange={(e) => {
              const url = e.target.value
              change({ url, query: [...parseQuery(url), ...draft.query.filter((r) => !r.enabled)] })
            }}
          />
        </div>
        {busy ? (
          <button className="send cancel" onClick={() => window.desktop.http.cancel()}>
            <Square size={14} />
            取消
          </button>
        ) : (
          <button className="send" title={'发送请求 (' + shortcut + ')'} onClick={send}>
            <Send size={16} />
            发送
          </button>
        )}
        <button className="http-action" title="请求历史" disabled={busy} onClick={() => showHistory(true)}>
          <History size={17} />
          历史
        </button>
        <button
          className="http-action"
          aria-label="清空请求"
          title="清空请求 (Ctrl+D)"
          disabled={busy}
          onClick={() => load(blankRequest())}
        >
          <Eraser size={17} />
        </button>
      </div>
      <Split
        vertical
        ratio={0.41}
        min={166}
        rest={144}
        first={
          <div className="http-config" inert={busy}>
            <RequestPanel key={revision} draft={draft} change={change} />
          </div>
        }
        second={
          <ResponsePanel
            key={result ? 'response' : 'waiting'}
            result={result}
            error={error}
            busy={busy}
            shortcut={shortcut}
          />
        }
      />
      {open && (
        <FlatDialog title="请求历史" width={620} onCancel={() => showHistory(false)}>
          <div className="http-history">
            <div>
              仅在当前窗口保留最近 20 条请求，包含鉴权信息。
              <button disabled={!history.length} onClick={() => setHistory([])}>
                <Trash2 size={14} />
                清空历史
              </button>
            </div>
            {!history.length && <p>暂无请求记录</p>}
            {history.map(({ draft, time, status }, i) => (
              <button key={i} onClick={() => load(draft)} title="载入请求，不自动发送">
                <strong data-method={draft.method}>{draft.method}</strong>
                <span>{draft.url.split(/[?#]/, 1)[0]}</span>
                <b className={statusClass(status)}>{status}</b>
                <time>{time}</time>
              </button>
            ))}
          </div>
        </FlatDialog>
      )}
    </div>
  )
}
