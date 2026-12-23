import { useLayoutEffect, useRef, type RefObject } from 'react'
import type ImageViewer from 'luna-image-viewer'
import { observeCanvas } from './observeCanvas'

type Props = {
  image: HTMLImageElement
  canvas: HTMLCanvasElement
  viewer: RefObject<ImageViewer | null>
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max))

// Luna 1.1 exposes zoom and rotation but no pan setter. Update its own offsets
// so the next wheel zoom or Space drag starts from the navigated position.
function centerAt(viewer: ImageViewer, view: DOMRect, x: number, y: number) {
  const data = viewer['imageData']
  const sideways = data.rotate % 180 !== 0
  const width = sideways ? data.height : data.width
  const height = sideways ? data.width : data.height
  const start = (fraction: number, size: number, available: number) =>
    size <= available ? (available - size) / 2 : -clamp(fraction * size - available / 2, size - available)
  data.left = start(x, width, view.width) + (width - data.width) / 2
  data.top = start(y, height, view.height) + (height - data.height) / 2
  viewer['render']()
}

export function ScreenshotNavigator({ image, canvas, viewer }: Props) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const nav = ref.current!
    const pane = nav.parentElement!
    const thumb = nav.querySelector('canvas')!
    const frame = nav.querySelector('span')!
    let previous = ''
    let drag: { id: number; x: number; y: number; dx: number; dy: number; moved: boolean } | undefined

    function draw() {
      const view = pane.getBoundingClientRect()
      const rect = canvas.getBoundingClientRect()
      if (!rect.width || !rect.height || !view.width || !view.height) {
        nav.hidden = true
        return
      }
      const left = clamp((view.left - rect.left) / rect.width, 1)
      const top = clamp((view.top - rect.top) / rect.height, 1)
      const right = clamp((view.right - rect.left) / rect.width, 1)
      const bottom = clamp((view.bottom - rect.top) / rect.height, 1)
      nav.hidden = left === 0 && top === 0 && right === 1 && bottom === 1
      if (nav.hidden) return

      const angle = viewer.current?.['imageData'].rotate ?? 0
      const sideways = angle % 180 !== 0
      const w = sideways ? image.naturalHeight : image.naturalWidth
      const h = sideways ? image.naturalWidth : image.naturalHeight
      const scale = Math.min(158 / w, 168 / h, (view.width * 0.4) / w, (view.height * 0.32) / h)
      const width = Math.round(w * scale)
      const height = Math.round(h * scale)
      const key = [width, height, angle, devicePixelRatio].join('/')
      if (previous !== key) {
        previous = key
        thumb.width = Math.round(width * devicePixelRatio)
        thumb.height = Math.round(height * devicePixelRatio)
        thumb.style.width = width + 'px'
        thumb.style.height = height + 'px'
        const ctx = thumb.getContext('2d')!
        ctx.translate(thumb.width / 2, thumb.height / 2)
        ctx.rotate((angle * Math.PI) / 180)
        ctx.imageSmoothingQuality = 'high'
        const dx = sideways ? thumb.height : thumb.width
        const dy = sideways ? thumb.width : thumb.height
        ctx.drawImage(image, -dx / 2, -dy / 2, dx, dy)
      }
      frame.style.left = left * 100 + '%'
      frame.style.top = top * 100 + '%'
      frame.style.width = (right - left) * 100 + '%'
      frame.style.height = (bottom - top) * 100 + '%'
    }

    function jump(clientX: number, clientY: number) {
      if (!viewer.current) return
      const map = thumb.getBoundingClientRect()
      centerAt(
        viewer.current,
        pane.getBoundingClientRect(),
        (clientX - map.left) / map.width,
        (clientY - map.top) / map.height
      )
    }
    nav.onpointerdown = (e) => {
      if (e.button !== 0 || drag) return
      e.preventDefault()
      nav.focus({ preventScroll: true })
      nav.setPointerCapture(e.pointerId)
      const box = frame.getBoundingClientRect()
      const inside =
        e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom
      drag = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        dx: inside ? e.clientX - box.left - box.width / 2 : 0,
        dy: inside ? e.clientY - box.top - box.height / 2 : 0,
        moved: false
      }
      canvas.dataset.navigating = ''
      if (!inside) jump(e.clientX, e.clientY)
    }
    nav.onpointermove = (e) => {
      if (!drag || e.pointerId !== drag.id) return
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 2) return
      drag.moved = true
      jump(e.clientX - drag.dx, e.clientY - drag.dy)
    }
    nav.onpointerup = (e) => {
      if (drag && e.pointerId === drag.id && !drag.moved) jump(e.clientX, e.clientY)
    }
    function end() {
      drag = undefined
      delete canvas.dataset.navigating
    }
    nav.onlostpointercapture = end
    nav.onkeydown = (e) => {
      // Let Space start panning when the pointer has returned to the main viewer.
      if (e.code === 'Space' && canvas.parentElement?.matches(':hover')) return
      const rect = canvas.getBoundingClientRect()
      const view = pane.getBoundingClientRect()
      let x = view.left + view.width / 2 - rect.left
      let y = view.top + view.height / 2 - rect.top
      switch (e.key) {
        case 'ArrowLeft':
          x -= view.width / 3
          break
        case 'ArrowRight':
          x += view.width / 3
          break
        case 'ArrowUp':
          y -= view.height / 3
          break
        case 'ArrowDown':
          y += view.height / 3
          break
        case 'Enter':
        case ' ':
          x = rect.width / 2
          y = rect.height / 2
          break
        default:
          return
      }
      e.preventDefault()
      if (viewer.current) centerAt(viewer.current, view, x / rect.width, y / rect.height)
    }
    const stop = observeCanvas(pane, canvas, draw)
    return () => {
      stop()
      end()
      nav.onpointerdown = nav.onpointermove = nav.onpointerup = nav.onlostpointercapture = null
      nav.onkeydown = null
    }
  }, [canvas, image, viewer])
  return (
    <button
      ref={ref}
      type="button"
      hidden
      className="inspect-navigator"
      aria-label="截图缩略图导航"
      title="点击跳转，拖动可视框或按方向键平移"
    >
      <canvas aria-hidden="true" />
      <span className="inspect-viewport" aria-hidden="true" />
    </button>
  )
}
