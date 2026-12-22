import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { useApp } from '../../store'
import { Copy, useCommand } from '../shared'
import { useWorkerJob } from '../useWorkerJob'

interface Response {
  text?: string
  preview?: ImageBitmap
  error?: string
}

export function Decode({ visible, show }: { visible: boolean; show: () => void }) {
  const active = useApp((s) => s.routes[s.cursor] === 'qr')
  const picker = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [dragging, setDragging] = useState(false)
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const job = useWorkerJob()

  function clear() {
    job.cancel()
    setText('')
    setError('')
    setName('')
    setDragging(false)
    if (canvas.current) canvas.current.width = 0
  }

  function decode(file: File) {
    clear()
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('请选择 PNG、JPEG 或 WebP 图片')
      return
    }
    if (file.size > 20 * 1024 * 1024) {
      setError('图片过大，请选择 20 MB 以内的图片')
      return
    }
    job.run<Response>(
      new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' }),
      file,
      ({ text, preview, error }) => {
        if (preview && canvas.current) {
          const target = canvas.current
          target.width = preview.width
          target.height = preview.height
          target.getContext('bitmaprenderer')!.transferFromImageBitmap(preview)
          setName(file.name || '粘贴的图片')
        }
        if (text) setText(text)
        else setError(error || '未识别到二维码，请换用更清晰、完整的图片')
      },
      () => setError('图片解析失败，请重试')
    )
  }

  const paste = useEffectEvent((event: ClipboardEvent) => {
    const file = event.clipboardData?.files[0]
    if (!file) return
    event.preventDefault()
    decode(file)
  })
  useEffect(() => {
    if (!visible || !active) return
    const handler = (event: ClipboardEvent) => paste(event)
    document.addEventListener('paste', handler)
    return () => document.removeEventListener('paste', handler)
  }, [active, visible])

  useCommand('qr', (cmd) => {
    if (visible && cmd === 'clear') clear()
    if (cmd === 'open') {
      show()
      picker.current?.click()
    }
  })

  return (
    <div
      className="qr-panes"
      hidden={!visible}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        const file = e.dataTransfer.files[0]
        if (file) decode(file)
      }}
    >
      <div className="flat-column">
        <div className="flat-row">
          <b>二维码图片</b>
          <small className="space muted qr-name" title={name}>
            {name}
          </small>
          <button onClick={clear} disabled={!job.busy && !name && !error}>
            清空
          </button>
        </div>
        <input
          ref={picker}
          type="file"
          hidden
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) decode(file)
          }}
        />
        <button
          className={'qr-drop' + (dragging ? ' dragging' : '')}
          aria-label="选择图片文件"
          onClick={() => picker.current?.click()}
        >
          <canvas ref={canvas} hidden={!name} role="img" aria-label="原图预览" />
          {!name && (
            <>
              <ImagePlus size={34} />
              <b>{job.busy ? '正在解析…' : '点击或拖放图片到这里'}</b>
              <small className="muted">PNG、JPEG 或 WebP，最大 20 MB</small>
            </>
          )}
          <span>{name ? '更换图片' : '选择图片文件'}</span>
          <small className="muted">也可按 Ctrl+V 或 ⌘V 粘贴图片</small>
        </button>
      </div>
      <div className="flat-column">
        <div className="flat-row">
          <b>解析结果</b>
          <small className={'space ' + (text ? 'success' : 'muted')} role="status">
            {text ? '解析成功' : '仅在本机解析'}
          </small>
          <Copy key={text} value={text} label="复制结果" />
        </div>
        <textarea
          readOnly
          aria-label="解析结果"
          value={text}
          placeholder={job.busy ? '正在解析…' : '选择图片后自动解析'}
        />
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
      </div>
    </div>
  )
}
