import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Download, ImagePlus, Plus, ShieldCheck, CheckCircle2, CircleAlert, LoaderCircle } from 'lucide-react'
import { defaults, type CompressionRow, type CompressionSettings } from '../../../../shared/compression'
import { useApp } from '../../store'
import { useCommand } from '../shared'
import { Preview, bytes } from './Preview'
import './compression.scss'

const api = window.desktop.compression
const labels = {
  ready: '可导出',
  skipped: '未变小',
  waiting: '等待中',
  running: '压缩中',
  cancelled: '已取消',
  failed: '失败'
}
const busy = (row: CompressionRow) => row.status === 'waiting' || row.status === 'running'

export default function Compression() {
  const active = useApp((s) => s.routes[s.cursor] === 'compress' && !s.dialog)
  const [rows, setRows] = useState<CompressionRow[]>([])
  const [selected, select] = useState(0)
  const [settings, configure] = useState(defaults)
  const [drag, setDrag] = useState(false)
  const [zoom, setZoom] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, report] = useState('')
  const [failed, setFailed] = useState<number[]>([])
  const version = useRef(0)
  const [adding, setAdding] = useState(false)
  const current = rows.find((r) => r.id === selected) ?? rows[0]
  const ready = rows.filter((r) => r.status === 'ready')
  const pending = rows.filter(busy).length
  const skipped = rows.filter((r) => r.status === 'skipped').length
  const errors = rows.filter((r) => r.status === 'failed' || r.status === 'cancelled').length
  const savings = ready.reduce((sum, row) => sum + row.size! - row.output!, 0)
  const formats = new Set(rows.map((r) => r.format))
  useEffect(() => api.listen(setRows), [])
  function reset() {
    report('')
    setFailed([])
  }
  function choose() {
    if (saving || adding) return
    reset()
    api.choose().catch(() => report('无法打开图片，请重试'))
  }
  async function add(files: File[]) {
    if (saving || adding || !files.length) return
    reset()
    const stamp = version.current
    setAdding(true)
    for (const file of files) {
      if (stamp !== version.current) break
      try {
        await api.add(file)
      } catch {
        report('无法添加 ' + file.name)
      }
    }
    setAdding(false)
  }
  const paste = useEffectEvent((e: ClipboardEvent) => {
    if (e.clipboardData?.files.length) {
      e.preventDefault()
      void add(Array.from(e.clipboardData.files))
    }
  })
  useEffect(() => {
    if (!active) return
    const handler = (e: ClipboardEvent) => paste(e)
    document.addEventListener('paste', handler)
    return () => document.removeEventListener('paste', handler)
  }, [active])
  function action(kind: 'cancel' | 'clear' | 'retry') {
    if (saving) return
    reset()
    if (kind !== 'retry') version.current++
    if (kind === 'clear') {
      select(0)
      setZoom(false)
    }
    api.action(kind).catch(() => report('任务操作失败'))
  }
  function change(update: Partial<CompressionSettings>) {
    reset()
    const next = { ...settings, ...update }
    configure(next)
    api.change(next).catch(() => {
      configure(settings)
      report('无法更新压缩设置')
    })
  }
  async function save(single = false, ids = ready.map((r) => r.id)) {
    if (saving || adding || !ids.length || pending || (single && !current?.output)) return
    setSaving(true)
    try {
      const result = await api.save(single ? [current.id] : ids, single)
      if (!result) return
      setFailed(result.errors)
      report(
        (result.name ? '已保存 ' + result.name : '已导出 ' + result.saved + ' 张') +
          ' · 节省 ' +
          bytes(result.bytes) +
          (result.errors.length ? ' · ' + result.errors.length + ' 张导出失败，请检查目录权限或剩余空间' : '')
      )
    } catch {
      report('导出失败，请检查保存位置和剩余空间')
    } finally {
      setSaving(false)
    }
  }
  useCommand('compress', (cmd) => {
    if (cmd === 'open') choose()
    if (cmd === 'clear') action('clear')
    if (cmd === 'save') void save(true)
  })
  function quality(key: 'pngQuality' | 'jpegQuality' | 'webpQuality', label: string) {
    return (
      <label>
        质量{' '}
        <input
          aria-label={label + ' 质量'}
          type="range"
          min="1"
          max="100"
          value={settings[key]}
          onChange={(e) => change({ [key]: Number(e.target.value) })}
        />
        <output>{settings[key]}</output>
      </label>
    )
  }
  return (
    <div
      className={'flat-page compress-page' + (drag ? ' dragging' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        setDrag(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        void add(Array.from(e.dataTransfer.files))
      }}
    >
      <header>
        <button className="add" onClick={choose} disabled={saving || adding}>
          <Plus size={16} />
          添加图片
        </button>
        {!!rows.length && (
          <>
            {pending > 0 || adding ? (
              <button onClick={() => action('cancel')}>取消任务</button>
            ) : (
              errors > 0 && (
                <button disabled={saving} onClick={() => action('retry')}>
                  重试
                </button>
              )
            )}
            <button disabled={saving} onClick={() => action('clear')}>
              清空
            </button>
          </>
        )}
        <span className="space" />
        {!rows.length ? (
          <small className="muted">
            <ShieldCheck size={15} />
            仅在本机处理，保留原图
          </small>
        ) : (
          <>
            <span className="compress-progress" role="status">
              {pending
                ? '处理中 ' + (rows.length - pending) + ' / ' + rows.length
                : '共 ' +
                  rows.length +
                  ' 张' +
                  (skipped ? ' · 跳过 ' + skipped : '') +
                  (errors ? ' · 未完成 ' + errors : '')}
            </span>
            <button
              className="primary"
              disabled={saving || adding || !!pending || !ready.length}
              onClick={() => save()}
            >
              <Download size={15} />
              {saving ? '导出中…' : '导出全部'}
            </button>
          </>
        )}
      </header>
      {notice && (
        <p role="status" className="compress-notice">
          {notice}
          {!!failed.length && (
            <button onClick={() => save(false, failed)} disabled={saving}>
              重试导出
            </button>
          )}
        </p>
      )}
      {!rows.length ? (
        <button className="compress-drop" onClick={choose}>
          <span>
            <ImagePlus size={34} />
          </span>
          <b>将图片拖到这里</b>
          <p>支持多张 PNG、JPEG 和 WebP，单张最大 64 MiB</p>
          <strong>选择图片</strong>
          <small>或按 {window.desktop.platform === 'darwin' ? '⌘V' : 'Ctrl+V'} 粘贴图片</small>
        </button>
      ) : (
        <>
          <fieldset disabled={saving} className="compress-settings">
            {formats.has('png') && (
              <div>
                PNG{' '}
                <select
                  aria-label="PNG 模式"
                  value={settings.palette ? 'palette' : 'lossless'}
                  onChange={(e) => change({ palette: e.target.value === 'palette' })}
                >
                  <option value="lossless">无损优化</option>
                  <option value="palette">减色压缩（有损）</option>
                </select>
                {settings.palette && quality('pngQuality', 'PNG')}
              </div>
            )}
            {formats.has('jpeg') && <div>JPEG {quality('jpegQuality', 'JPEG')}</div>}
            {formats.has('webp') && (
              <div>
                WebP{' '}
                <select
                  aria-label="WebP 模式"
                  value={settings.webpLossless ? 'lossless' : 'lossy'}
                  onChange={(e) => change({ webpLossless: e.target.value === 'lossless' })}
                >
                  <option value="lossless">无损优化</option>
                  <option value="lossy">有损压缩</option>
                </select>
                {!settings.webpLossless && quality('webpQuality', 'WebP')}
              </div>
            )}
            {settings.palette && formats.has('png') && (
              <small className="warning">减色可能改变渐变和半透明边缘</small>
            )}
          </fieldset>
          <div className="compress-list">
            <div className="grid">
              <span>文件名</span>
              <span>像素尺寸</span>
              <span>原大小</span>
              <span>压缩后</span>
              <span>节省</span>
              <span>状态</span>
            </div>
            {rows.map((r) => (
              <button
                key={r.id}
                className="grid"
                data-status={r.status}
                aria-pressed={r === current}
                onClick={() => select(r.id)}
                title={r.message || r.name}
              >
                <span>{r.name}</span>
                <span>{r.width ? r.width + ' × ' + r.height : '—'}</span>
                <span>{bytes(r.size)}</span>
                <span>{bytes(r.output)}</span>
                <span className="success">
                  {r.output ? ((1 - r.output / r.size!) * 100).toFixed(1) + '%' : '—'}
                </span>
                <span className={r.status === 'failed' ? 'error' : r.output ? 'success' : 'muted'}>
                  {r.output ? (
                    <CheckCircle2 size={14} />
                  ) : r.status === 'failed' ? (
                    <CircleAlert size={14} />
                  ) : r.status === 'running' ? (
                    <LoaderCircle size={14} />
                  ) : null}
                  {labels[r.status]}
                </span>
              </button>
            ))}
          </div>
          <div className="compress-tools">
            <b title={current.name}>{current.name}</b>
            <small className="muted">
              {current.format?.toUpperCase()} {current.mode}
            </small>
            <span className="space" />
            <button aria-pressed={!zoom} onClick={() => setZoom(false)}>
              适应窗口
            </button>
            <button aria-pressed={zoom} onClick={() => setZoom(true)}>
              100%
            </button>
            <button disabled={!current.output || saving || !!pending || adding} onClick={() => save(true)}>
              另存当前
            </button>
          </div>
          {active && (current.status === 'ready' || current.status === 'skipped') ? (
            <Preview key={current.id + '-' + current.revision + '-' + zoom} row={current} zoom={zoom} />
          ) : (
            <p className={'compress-placeholder ' + (current.message ? 'error' : 'muted')}>
              {current.message ?? labels[current.status]}
            </p>
          )}
          <footer>
            <small className="muted">
              <ShieldCheck size={15} />
              保留原图，导出时移除 EXIF 和 GPS
            </small>
            <span className="space" />
            <span>
              {ready.length} 张可导出 · 可节省 <b className="success">{bytes(savings)}</b>
            </span>
          </footer>
        </>
      )}
    </div>
  )
}
