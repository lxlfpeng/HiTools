import { useState, useEffect, useRef } from 'react'
import type { Digests } from '../../../shared/settings'
import { Copy, Tabs, paste, useCommand } from './shared'

const algorithms = ['MD5', 'SHA-1', 'SHA-256', 'SHA-512']
export default function Hash() {
  const [mode, setMode] = useState(0)
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const [textHash, setTextHash] = useState<Digests>()
  const [fileHash, setFileHash] = useState<Digests>()
  const [expected, verify] = useState('')
  const [upper, setUpper] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ticket = useRef(0)
  const fileTicket = useRef(0)
  async function calculate(value: string) {
    const id = ++ticket.current
    try {
      const result = await window.desktop.hashes('text', value)
      if (ticket.current === id) setTextHash(result)
    } catch {
      if (ticket.current === id) setTextHash(undefined)
    }
  }
  useEffect(() => {
    ++ticket.current
    setTextHash(undefined)
    if (text) {
      const timer = setTimeout(() => calculate(text), 180)
      return () => clearTimeout(timer)
    }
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
        setFileHash(result)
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
    if (cmd === 'clear') clear()
  })
  const result = mode ? fileHash : textHash
  const value = (name: string) => (upper ? result?.values[name].toUpperCase() : result?.values[name])
  const match = algorithms.find((name) => result?.values[name] === expected.trim().toLowerCase())
  const status = result
    ? (mode ? '计算完成' : 'UTF-8') + '  ·  ' + result.bytes.toLocaleString() + ' 字节'
    : mode
      ? '按文件原始字节计算，不转换编码'
      : '按 UTF-8 自动计算，保留空格和换行'
  return (
    <div className="flat-page hashes">
      <Tabs items={['文本哈希', '文件哈希']} index={mode} select={setMode} />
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
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
          />
        )}
      </div>
      <div className="hash-results">
        <div className="flat-row">
          <b>哈希结果</b>
          <div className="space" />
          <label>
            <input type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} /> 大写
          </label>
          <Copy
            label="复制全部"
            value={result ? algorithms.map((a) => a + '  ' + value(a)).join('\n') : ''}
          />
        </div>
        {algorithms.map((name) => (
          <div key={name} className="flat-row tone">
            <b>{name}</b>
            <output aria-label={name}>{value(name)}</output>
            <Copy value={value(name) || ''} />
          </div>
        ))}
        <div className="flat-row">
          校验
          <input
            type="text"
            value={expected}
            placeholder="粘贴预期哈希值，自动匹配算法（可选）"
            onChange={(e) => verify(e.target.value)}
          />
          {result && expected.trim() && (
            <span className={match ? 'success' : 'error'}>{match ? match + ' 匹配' : '不匹配'}</span>
          )}
        </div>
      </div>
    </div>
  )
}
