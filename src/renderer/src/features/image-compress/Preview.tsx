import { useEffect, useRef, useState } from 'react'
import { decodePreview } from '../imagePreview'
import type { CompressionRow } from '../../../../shared/compression'

export function bytes(value?: number) {
  if (value === undefined) return '—'
  if (value < 1024) return value + ' B'
  return value < 1048576 ? (value / 1024).toFixed(1) + ' KiB' : (value / 1048576).toFixed(2) + ' MiB'
}
export function Preview({ row, zoom }: { row: CompressionRow; zoom: boolean }) {
  const first = useRef<HTMLCanvasElement>(null)
  const second = useRef<HTMLCanvasElement>(null)
  const [error, setError] = useState(false)
  const { id, revision, width, height, orientation, format } = row
  useEffect(() => {
    let disposed = false
    async function draw(canvas: HTMLCanvasElement | null, data: Uint8Array<ArrayBuffer>) {
      if (disposed || !canvas) return
      const options =
        !zoom && width && height && Math.max(width, height) > 1280
          ? width > height
            ? { resizeWidth: 1280 }
            : { resizeHeight: 1280 }
          : {}
      const blob = new Blob([data])
      let image: ImageBitmap
      if (canvas === first.current && orientation && orientation > 1 && width && height) {
        // sharp reports display dimensions, but the original is still encoded
        // in camera coordinates. The compressed file is already upright.
        const swap = orientation >= 5 && orientation <= 8
        const size = {
          width: swap ? height : width,
          height: swap ? width : height,
          orientation,
          type: format
        }
        const bytes =
          data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
            ? data.buffer
            : data.slice().buffer
        image = (
          await decodePreview(blob, bytes, size, zoom ? Math.max(width, height) : 1280)
        ).transferToImageBitmap()
      } else image = await createImageBitmap(blob, options)
      if (disposed) {
        image.close()
        return
      }
      canvas.width = image.width
      canvas.height = image.height
      canvas.getContext('bitmaprenderer')!.transferFromImageBitmap(image)
    }
    async function show() {
      const { original, result } = await window.desktop.compression.preview(id, revision)
      await draw(first.current, original)
      if (result) await draw(second.current, result)
    }
    show().catch(() => {
      if (!disposed) setError(true)
    })
    return () => {
      disposed = true
    }
  }, [id, revision, zoom, width, height, orientation, format])
  if (error) return <p className="compress-placeholder error">无法预览，请确认原图未被移动或修改。</p>
  return (
    <div className={'compress-preview' + (zoom ? ' zoom' : '')}>
      {[first, second].map((ref, index) => (
        <section key={index}>
          <div>
            <b>{index ? '压缩后' : '原图'}</b>
            <small>{index ? bytes(row.output) : bytes(row.size)}</small>
          </div>
          <div
            className="compress-canvas"
            onScroll={(e) => {
              const peer = (index ? first : second).current?.parentElement
              if (peer && zoom) {
                peer.scrollLeft = e.currentTarget.scrollLeft
                peer.scrollTop = e.currentTarget.scrollTop
              }
            }}
          >
            {index && !row.output ? (
              <span>未变小，已跳过</span>
            ) : (
              <canvas ref={ref} role="img" aria-label={index ? '压缩后' : '原图'} />
            )}
          </div>
        </section>
      ))}
    </div>
  )
}
