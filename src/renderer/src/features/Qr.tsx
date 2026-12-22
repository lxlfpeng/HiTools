import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { QrCode } from 'lucide-react'
import { useWorkerJob } from './useWorkerJob'
import { Decode } from './qr/Decode'
import { Tabs, useCommand } from './shared'
import {
  drawQr,
  qrPng,
  qrSvg,
  defaults,
  type Appearance,
  levels,
  maxLength,
  tooLong,
  type Level,
  type Matrix
} from './qr/image'
import './qr/qr.scss'

function Preview({ modules, size, style }: { modules: Matrix; size: number; style: Appearance }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    drawQr(canvas.current!.getContext('2d')!, modules, size, style)
  }, [modules, size, style])
  return <canvas ref={canvas} width={size} height={size} role="img" aria-label="二维码" />
}

interface Result {
  modules?: Matrix
  error?: string
}
export default function Qr() {
  const [tab, setTab] = useState(0)
  const [style, setStyle] = useState(defaults)
  const [format, setFormat] = useState('PNG')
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
  const minSize = modules ? modules.length + (style.margin ? 8 : 0) : 0
  let problem = long ? tooLong : error
  if (modules && size < minSize) problem = `图片尺寸过小，请调至至少 ${Math.ceil(minSize / 8) * 8} px`
  else if (modules && style.background === style.foreground) problem = '前景色和背景色不能相同'
  const svg = modules && !problem && format === 'SVG' ? qrSvg(modules, size, style) : ''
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
    if (!modules || problem || (save && saving)) return
    invalidate()
    const id = revision.current
    if (save) setSaving(true)
    try {
      if (save && svg) {
        if (!(await window.desktop.saveText(svg, 'qrcode.svg'))) return
      } else {
        const png = await qrPng(modules, size, style)
        const bytes = new Uint8Array(await png.arrayBuffer())
        if (!(await window.desktop.exportQrPng(action, bytes))) return
      }
      if (id === revision.current) setNotice(save ? `${format} 已保存` : '图片已复制')
    } catch {
      if (id === revision.current) setFailure(save ? `保存 ${format} 失败，请重试` : '复制图片失败，请重试')
    } finally {
      if (save) setSaving(false)
    }
  }
  useCommand('qr', (cmd) => {
    if (tab !== 0) return
    if (cmd === 'clear') clear()
    if (cmd === 'save') void output('save')
  })
  return (
    <div className="flat-page qr-page">
      <Tabs items={['生成二维码', '解码二维码']} index={tab} select={setTab} />
      <div className="qr-panes" hidden={tab !== 0}>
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
            placeholder="输入文本或网址"
            spellCheck={false}
            onChange={(e) => change(e.target.value)}
          />
          <div className="qr-options">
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

            <label className="qr-size">
              图片尺寸
              <input
                aria-label="图片尺寸"
                type="range"
                min={128}
                max={1024}
                step={8}
                value={size}
                onChange={(e) => {
                  invalidate()
                  setSize(e.target.valueAsNumber)
                }}
              />
              <span>
                {size} × {size} px
              </span>
            </label>
            <div className="qr-colors">
              {(['foreground', 'background'] as const).map((key) => (
                <label key={key}>
                  {key === 'foreground' ? '前景色' : '背景色'}
                  <input
                    type="color"
                    value={style[key]}
                    onChange={(e) => {
                      invalidate()
                      setStyle({ ...style, [key]: e.target.value })
                    }}
                  />
                </label>
              ))}
              <label>
                <input
                  type="checkbox"
                  checked={style.margin}
                  onChange={(e) => {
                    invalidate()
                    setStyle({ ...style, margin: e.target.checked })
                  }}
                />
                保留白边
              </label>
            </div>
          </div>
        </div>
        <div className="flat-column">
          <div className="flat-row">
            <b className="space">二维码预览</b>
            <small role="status" className={failure ? 'error' : notice ? 'success' : 'muted'}>
              {failure || notice || '仅在本机生成'}
            </small>
          </div>
          <div className="qr-preview" aria-live="polite">
            {svg ? (
              <img alt="二维码" src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)} />
            ) : modules && !problem ? (
              <Preview modules={modules} size={size} style={style} />
            ) : (
              <div className={problem ? 'error' : 'muted'}>
                <QrCode size={32} strokeWidth={1.5} />
                {problem || (text ? '正在生成…' : '输入文本或网址后自动生成')}
              </div>
            )}
          </div>
          <div className="flat-toolbar">
            <select
              aria-label="导出格式"
              value={format}
              onChange={(e) => {
                invalidate()
                setFormat(e.target.value)
              }}
            >
              <option>PNG</option>
              <option>SVG</option>
            </select>
            <span className="space" />
            <button title="复制 PNG 图片" disabled={!modules || !!problem} onClick={() => output('copy')}>
              复制图片
            </button>
            <button
              className="primary"
              disabled={!modules || !!problem || saving}
              onClick={() => output('save')}
            >
              保存 {format}
            </button>
          </div>
        </div>
      </div>
      <Decode visible={tab === 1} show={() => setTab(1)} />
    </div>
  )
}
