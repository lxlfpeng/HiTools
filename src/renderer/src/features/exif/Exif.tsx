import { Fragment, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Aperture, Camera, ImageOff, ImagePlus, MapPin, ShieldCheck } from 'lucide-react'
import { photoSizeLimit, photoTooLarge } from '../../../../shared/photo'
import { useApp } from '../../store'
import { Copy, useCommand } from '../shared'
import { useWorkerJob } from '../useWorkerJob'
import type { Fields, PhotoInfo } from './metadata'
import type { PhotoResult } from './photo.worker'
import './exif.scss'

function Properties({ data }: { data: Fields }) {
  return (
    <dl>
      {Object.entries(data).map(([label, value]) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  )
}

function Details({ info }: { info: PhotoInfo }) {
  const count = Object.keys(info.tags).length
  if (!count)
    return (
      <div className="exif-empty" role="status">
        <Camera size={32} />
        <b>未找到 EXIF 信息</b>
        <p>截图、粘贴或转发的图片可能不含拍摄信息。请尝试选择相机原图。</p>
      </div>
    )
  return (
    <div className="exif-details">
      {Object.keys(info.device).length > 0 && (
        <section>
          <h2>
            <Camera />
            设备与时间
          </h2>
          <Properties data={info.device} />
        </section>
      )}
      {Object.keys(info.exposure).length > 0 && (
        <section>
          <h2>
            <Aperture />
            拍摄参数
          </h2>
          <Properties data={info.exposure} />
        </section>
      )}
      <section>
        <div className="flat-row">
          <h2 className="space">
            <MapPin />
            地理位置
          </h2>
          {info.coordinates && <Copy label="复制坐标" value={info.coordinates} />}
        </div>
        {Object.keys(info.location).length ? (
          <Properties data={info.location} />
        ) : (
          <p className="muted">未记录 GPS 位置</p>
        )}
      </section>
      <details>
        <summary>EXIF 标签（{count}）</summary>
        <Properties data={info.tags} />
      </details>
    </div>
  )
}

interface Photo {
  info: PhotoInfo
  file: Fields
  hasPreview: boolean
}

export default function Exif() {
  const active = useApp((s) => s.routes[s.cursor] === 'exif' && !s.dialog)
  const selection = useRef(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [dragging, setDragging] = useState(false)
  const [photo, setPhoto] = useState<Photo>()
  const [error, setError] = useState('')
  const job = useWorkerJob()

  function clear() {
    selection.current++
    job.cancel()
    setPhoto(undefined)
    setError('')
    setDragging(false)
    if (canvas.current) canvas.current.width = 0
  }

  async function choose() {
    const id = ++selection.current
    try {
      const selected = await window.desktop.choosePhoto()
      if (!selected || id !== selection.current) return
      if ('error' in selected) {
        clear()
        setError(selected.error)
      } else open(new File([selected.data], selected.name))
    } catch {
      if (id !== selection.current) return
      clear()
      setError('无法打开图片，请重试。')
    }
  }

  function open(file: File) {
    clear()
    if (file.size > photoSizeLimit) {
      setError(photoTooLarge)
      return
    }
    const fail = () => setError('图片解析失败，请重新选择文件。')
    job.run<PhotoResult>(
      new Worker(new URL('./photo.worker.ts', import.meta.url), { type: 'module' }),
      file,
      ({ info, preview, error }) => {
        if (!info) return error ? setError(error) : fail()
        if (preview && canvas.current) {
          const target = canvas.current
          target.width = preview.width
          target.height = preview.height
          target.getContext('bitmaprenderer')!.transferFromImageBitmap(preview)
        }
        setPhoto({
          info,
          hasPreview: !!preview,
          file: {
            文件名: file.name || '粘贴的图片',
            图片格式: info.format,
            文件大小:
              file.size >= 1048576
                ? (file.size / 1048576).toFixed(2) + ' MiB'
                : (file.size / 1024).toFixed(2) + ' KiB',
            像素尺寸: info.width && info.height ? info.width + ' × ' + info.height : '未知'
          }
        })
      },
      fail
    )
  }

  const paste = useEffectEvent((event: ClipboardEvent) => {
    const file = event.clipboardData?.files[0]
    if (!file) return
    event.preventDefault()
    open(file)
  })
  useEffect(() => {
    if (!active) return
    const handler = (event: ClipboardEvent) => paste(event)
    document.addEventListener('paste', handler)
    return () => document.removeEventListener('paste', handler)
  }, [active])

  useCommand('exif', (cmd) => {
    if (cmd === 'clear') clear()
    if (cmd === 'open') void choose()
  })

  const summary = photo
    ? Object.entries({ ...photo.file, ...photo.info.device, ...photo.info.exposure, ...photo.info.location })
        .map(([label, value]) => label + '：' + value)
        .join('\n')
    : ''

  return (
    <div
      className={'flat-page exif-page' + (dragging ? ' dragging' : '')}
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
        if (file) open(file)
      }}
    >
      <div className="flat-row">
        <small className="space muted">
          <ShieldCheck size={15} />
          仅在本机读取，不上传照片
        </small>
        {photo && <Copy value={summary} label="复制摘要" />}
        {(photo || error || job.busy) && <button onClick={clear}>清空</button>}
      </div>
      <div className={'exif-body' + (photo ? ' loaded' : '')}>
        <div className="flat-column">
          <button className="exif-drop" onClick={choose} aria-label={photo ? '更换图片' : '选择图片'}>
            <canvas ref={canvas} hidden={!photo?.hasPreview} role="img" aria-label="照片预览" />
            {!photo ? (
              <>
                <ImagePlus size={40} />
                <b>{job.busy ? '正在读取照片…' : '将照片拖到这里'}</b>
                <p className="muted">查看拍摄设备、时间、地理位置和拍摄参数</p>
                <span>选择图片</span>
                <small className="muted">
                  也可按 {window.desktop.platform === 'darwin' ? '⌘V' : 'Ctrl+V'} 粘贴图片
                </small>
                <small className="muted">JPEG、HEIC / HEIF、PNG、WebP、AVIF、TIFF · 最大 64 MiB</small>
              </>
            ) : (
              <>
                {!photo.hasPreview && (
                  <>
                    <ImageOff size={28} />
                    <p className="muted">此图片暂不支持预览</p>
                  </>
                )}
                <span>更换图片</span>
              </>
            )}
          </button>
          {photo && (
            <section>
              <Properties data={photo.file} />
            </section>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        {photo && <Details info={photo.info} />}
      </div>
    </div>
  )
}
