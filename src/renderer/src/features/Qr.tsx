import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { QrCode } from 'lucide-react'
import { useWorkerJob } from './useWorkerJob'
import { useCommand } from './shared'
import { drawQr, qrPng, levels, maxLength, tooLong, type Level, type Matrix } from './qr/image'
import './qr/qr.scss'

function Preview({ modules }: { modules: Matrix }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const element = canvas.current!
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      const size = Math.floor(Math.min(width, height) * window.devicePixelRatio)
      if (size < modules.length + 8) return
      element.width = element.height = size
      drawQr(element.getContext('2d')!, modules, size)
    })
    observer.observe(element.parentElement!)
    return () => observer.disconnect()
  }, [modules])
  return <canvas ref={canvas} role="img" aria-label="二维码" />
}

interface Result {
  modules?: Matrix
  error?: string
}
export default function Qr() {
  const [text, setText] = useState('')
  const [level, setLevel] = useState<Level>('M')
  const [size, setSize] = useState(512)
  const [result, setResult] = useState<Result>({})
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const revision = useRef(0)
  const job = useWorkerJob()
  const { modules, error } = result
  const long = text.length > maxLength
  const count = long ? null : new TextEncoder().encode(text).length

  useEffect(() => {
    if (!text || long) return
    const timer = setTimeout(() => {
      job.run<Result>(
        new Worker(new URL('./qr/encode.worker.ts', import.meta.url), { type: 'module' }),
        { text, level },
        setResult,
        () => setResult({ error: '二维码生成失败' })
      )
    }, 150)
    return () => clearTimeout(timer)
  }, [text, level, long])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 1800)
    return () => clearTimeout(timer)
  }, [notice])
  function invalidate() {
    revision.current++
    setNotice('')
    setFailure('')
  }
  function change(value: string) {
    invalidate()
    if (value === text) return
    job.cancel()
    setResult({})
    setText(value)
  }
  function clear() {
    change('')
    input.current?.focus()
  }
  async function paste() {
    const id = revision.current
    try {
      const value = await window.desktop.pasteText()
      if (id !== revision.current) return
      if (value) change(value.replace(/\r\n?/g, '\n'))
      input.current?.focus()
    } catch {
      if (id === revision.current) setFailure('读取剪贴板失败')
    }
  }
  async function output(action: 'copy' | 'save') {
    const save = action === 'save'
    if (!modules || (save && saving)) return
    invalidate()
    const id = revision.current
    if (save) setSaving(true)
    try {
      const png = await qrPng(modules, size)
      const bytes = new Uint8Array(await png.arrayBuffer())
      if (!(await window.desktop.exportQrPng(action, bytes))) return
      if (id === revision.current) setNotice(save ? 'PNG 已保存' : '图片已复制')
    } catch {
      if (id === revision.current) setFailure(save ? '保存 PNG 失败，请重试' : '复制图片失败，请重试')
    } finally {
      if (save) setSaving(false)
    }
  }
  useCommand('qr', (cmd) => {
    if (cmd === 'clear') clear()
    if (cmd === 'save') void output('save')
  })
  const problem = long ? tooLong : error
  return (
    <div className="flat-page qr-page">
      <div className="flat-toolbar">
        <label>
          图片尺寸
          <select
            value={size}
            onChange={(e) => {
              invalidate()
              setSize(Number(e.target.value))
            }}
          >
            {[256, 512, 1024].map((n) => (
              <option value={n} key={n}>
                {n} × {n} px
              </option>
            ))}
          </select>
        </label>
        <i />
        <label title="纠错等级越高，越能容忍局部污损，可容纳的内容越少">
          纠错等级
          <select
            value={level}
            onChange={(e) => {
              if (level === e.target.value) return
              invalidate()
              job.cancel()
              setResult({})
              setLevel(e.target.value as Level)
            }}
          >
            {Object.entries(levels).map(([key, label]) => (
              <option key={key} value={key}>
                {key} · {label}
              </option>
            ))}
          </select>
        </label>
        <span className="space" />
        <button disabled={!modules} onClick={() => output('copy')}>
          复制图片
        </button>
        <button className="primary" disabled={!modules || saving} onClick={() => output('save')}>
          保存 PNG
        </button>
      </div>
      <div className="qr-panes">
        <div className="flat-column">
          <div className="flat-row">
            <b>文本或网址</b>
            <small className="muted space">{count !== null && count + ' 字节'}</small>
            <button onClick={paste}>粘贴</button>
            <button onClick={clear}>清空</button>
          </div>
          <textarea
            aria-label="文本或网址"
            ref={input}
            value={text}
            spellCheck={false}
            onChange={(e) => change(e.target.value)}
          />
        </div>
        <div className="flat-column">
          <div className="flat-row">
            <b className="space">二维码预览</b>
            <small role="status" className={failure ? 'error' : notice ? 'success' : 'muted'}>
              {failure || notice || '仅在本机生成'}
            </small>
          </div>
          <div className="qr-preview" aria-live="polite">
            {modules ? (
              <Preview modules={modules} />
            ) : (
              <div className={problem ? 'error' : 'muted'}>
                <QrCode size={32} strokeWidth={1.5} />
                {problem || (text ? '正在生成…' : '输入文本或网址后自动生成')}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
