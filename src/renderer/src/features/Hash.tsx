import { useApp } from '../store'
import { useState, useEffect, useRef } from 'react'
import { previewLimit, type Digests } from '../../../shared/hash'
import { HashHistory } from './hash/HashHistory'
import { HashResults } from './hash/HashResults'
import { Tabs, paste, useCommand } from './shared'

export default function Hash() {
  const [mode, setMode] = useState(0)
  const historyRequested = useApp((s) => s.historyTarget === 'hash')
  useEffect(() => {
    if (!historyRequested) return
    useApp.setState({ historyTarget: undefined })
    setMode(2)
  }, [historyRequested])
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const [textHash, setTextHash] = useState<Digests>()
  const [fileHash, setFileHash] = useState<Digests>()
  const [expected, verify] = useState('')
  const [revision, setRevision] = useState(0)
  const auto = useRef<number | undefined>(undefined)
  const editing = useRef<{ batch: string; time: number } | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ticket = useRef(0)
  const fileTicket = useRef(0)
  async function calculate(value: string, batch?: string) {
    if (!batch) editing.current = undefined
    window.clearTimeout(auto.current)
    const id = ++ticket.current
    try {
      const result = await window.desktop.hashes('text', value, batch)
      if (ticket.current === id && result !== 'changed') {
        setTextHash(result)
        setRevision((n) => n + 1)
      }
    } catch {
      if (ticket.current === id) setTextHash(undefined)
    }
  }
  useEffect(() => {
    ++ticket.current
    setTextHash(undefined)
    if (!text) {
      editing.current = undefined
      return
    }
    const time = performance.now()
    const batch =
      editing.current && time - editing.current.time < 5000 ? editing.current.batch : crypto.randomUUID()
    editing.current = { batch, time }
    auto.current = window.setTimeout(() => calculate(text, batch), 180)
    return () => window.clearTimeout(auto.current)
  }, [text])
  const [fileName, setFileName] = useState('')
  const [percent, progress] = useState(0)
  const [cancelled, cancel] = useState(false)
  useEffect(
    () =>
      window.desktop.onHashProgress((data) => {
        if (data.ticket !== fileTicket.current) return
        progress(data.percent)
      }),
    []
  )
  async function file(action: 'choose' | 'repeat' | 'cancel') {
    const id = ++fileTicket.current
    try {
      if (action === 'choose') {
        const name = await window.desktop.chooseHash()
        if (!name || id !== fileTicket.current) return
        setFileName(name)
      }
      setBusy(action !== 'cancel')
      setFileHash(undefined)
      cancel(action === 'cancel')
      setError('')
      progress(0)
      const result = await window.desktop.hashes(action === 'cancel' ? 'cancel' : 'repeat', undefined, id)
      if (id === fileTicket.current && result) {
        if (result === 'changed') {
          progress(0)
          setError('计算期间文件已变更，请重新计算')
          return
        }
        setFileHash(result)
        setRevision((n) => n + 1)
        progress(100)
      }
    } catch {
      if (id === fileTicket.current) {
        setFileHash(undefined)
        progress(0)
        setError('读取失败，请检查文件和访问权限')
      }
    } finally {
      // Queued progress notifications can arrive after the IPC reply.
      if (id === fileTicket.current) {
        ++fileTicket.current
        setBusy(false)
      }
    }
  }
  function clear() {
    if (mode) {
      void file('cancel')
      setFileName('')
      cancel(false)
    } else {
      ++ticket.current
      setText('')
      setTextHash(undefined)
      input.current?.focus()
    }
    verify('')
  }
  useCommand('hash', (cmd) => {
    if (cmd === 'open' && !busy) {
      setMode(1)
      void file('choose')
    }
    if (cmd === 'clear' && mode !== 2) clear()
  })
  const result = mode ? fileHash : textHash
  const status = result
    ? (mode ? '计算完成' : 'UTF-8') + '  ·  ' + result.bytes.toLocaleString() + ' 字节'
    : mode
      ? '按文件原始字节计算，不转换编码'
      : '按 UTF-8 自动计算，保留空格和换行'
  return (
    <div className="flat-page hashes">
      <Tabs items={['文本哈希', '文件哈希', '历史记录']} index={mode} select={setMode} />
      {mode === 2 ? (
        <HashHistory revision={revision} />
      ) : (
        <>
          <div className="flat-toolbar">
            {mode ? (
              <>
                <button className="primary" disabled={busy} onClick={() => file('choose')}>
                  选择文件
                </button>
                <button disabled={busy || !fileName} onClick={() => file('repeat')}>
                  重新计算
                </button>
                {busy && <button onClick={() => file('cancel')}>取消</button>}
              </>
            ) : (
              <>
                <button className="primary" onClick={() => calculate(text)}>
                  计算
                </button>
                <button onClick={() => paste(input.current!, setText)}>粘贴</button>
              </>
            )}
            <button onClick={clear}>清空</button>
            {!mode && (
              <>
                <i />
                <span className="muted">{status}</span>
              </>
            )}
            <span className="space" />
            <small className="muted">
              {mode
                ? '历史记录保留文件路径，不保存文件内容'
                : '本机历史记录保留前 ' + previewLimit + ' 个字符'}
            </small>
          </div>
          <div className="hash-main">
            {mode ? (
              <div className="file-info">
                <b>{fileName || '尚未选择文件'}</b>
                <progress value={percent} max={100} />
                <span className={error ? 'error' : 'muted'}>
                  {error || (busy ? '正在计算…' : cancelled && fileName ? '已取消计算' : status)}
                </span>
              </div>
            ) : (
              <textarea
                aria-label="输入"
                ref={input}
                value={text}
                onBlur={() => {
                  editing.current = undefined
                }}
                onPaste={() => {
                  editing.current = undefined
                }}
                onChange={(e) => setText(e.target.value)}
                spellCheck={false}
              />
            )}
          </div>
          <HashResults result={result} expected={expected} verify={verify} />
        </>
      )}
    </div>
  )
}
