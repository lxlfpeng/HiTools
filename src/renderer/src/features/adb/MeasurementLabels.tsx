import { useLayoutEffect, useMemo, useRef } from 'react'
import { observeCanvas } from './observeCanvas'
import { lengthValue, spacing } from './layoutDebug'
import { layersAt, type Box, type Widget } from './layoutTree'

interface Props {
  canvas: HTMLCanvasElement
  anchor: Box
  target?: Box
  dpi?: number
}

// Luna pans and resizes the canvas with CSS, then rotates around its centre.
// Only project the positions so text stays upright at a constant screen size.
function projection(canvas: HTMLCanvasElement, view: DOMRect) {
  const rect = canvas.getBoundingClientRect()
  const style = getComputedStyle(canvas)
  const rotation = style.transform === 'none' ? new DOMMatrix() : new DOMMatrix(style.transform)
  return new DOMMatrix()
    .translate(rect.left - view.left + rect.width / 2, rect.top - view.top + rect.height / 2)
    .multiply(rotation)
    .scale(parseFloat(style.width) / canvas.width, parseFloat(style.height) / canvas.height)
    .translate(-canvas.width / 2, -canvas.height / 2)
}

interface HoverProps {
  label: string
  canvas: HTMLCanvasElement
  nodes: Widget[]
  anchor?: Widget
  current?: Widget
}

export function WidgetHover({ label, canvas, nodes, anchor, current }: HoverProps) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const outline = ref.current!
    let frame = 0
    let pointer: PointerEvent | undefined
    let shown: Widget | undefined
    function hide() {
      cancelAnimationFrame(frame)
      frame = 0
      pointer = undefined
      shown = undefined
      outline.hidden = true
    }
    function schedule() {
      if (pointer && !frame) frame = requestAnimationFrame(update)
    }
    function move(event: PointerEvent) {
      if (event.buttons) return
      pointer = event
      schedule()
    }
    function update() {
      frame = 0
      if (!pointer) return
      if (canvas.hasAttribute('data-pan-ready')) return hide()
      // A stationary pointer can change targets as the viewer zooms or rotates.
      if (canvas.getAnimations().some((animation) => animation.playState === 'running')) {
        outline.hidden = true
        shown = undefined
        schedule()
        return
      }
      const view = outline.parentElement!.getBoundingClientRect()
      const matrix = projection(canvas, view)
      const point = matrix
        .inverse()
        .transformPoint({ x: pointer.clientX - view.left, y: pointer.clientY - view.top })
      const hit = layersAt(nodes, Math.floor(point.x), Math.floor(point.y))[0]
      if (!hit?.box || hit === anchor || hit === current) {
        shown = undefined
        outline.hidden = true
        return
      }
      if (shown === hit) return
      shown = hit
      const box = hit.box
      const a = matrix.transformPoint(box)
      const b = matrix.transformPoint({ x: box.x + box.width, y: box.y + box.height })
      outline.style.left = Math.min(a.x, b.x) + 'px'
      outline.style.top = Math.min(a.y, b.y) + 'px'
      outline.style.width = Math.abs(b.x - a.x) + 'px'
      outline.style.height = Math.abs(b.y - a.y) + 'px'
      outline.hidden = false
    }
    const changes = new MutationObserver(() => {
      shown = undefined
      schedule()
    })
    changes.observe(canvas, { attributes: true, attributeFilter: ['style', 'class', 'data-pan-ready'] })
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerleave', hide)
    canvas.addEventListener('pointerdown', hide)
    return () => {
      changes.disconnect()
      hide()
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerleave', hide)
      canvas.removeEventListener('pointerdown', hide)
    }
  }, [canvas, nodes, anchor, current])
  return <div ref={ref} className="inspect-widget-hover" aria-label={label} hidden />
}

function arrange(
  host: HTMLElement,
  canvas: HTMLCanvasElement,
  anchor: Box,
  lines: ReturnType<typeof spacing>['lines']
) {
  const view = host.getBoundingClientRect()
  if (!view.width || !view.height) return
  const matrix = projection(canvas, view)
  const point = (x: number, y: number) => matrix.transformPoint({ x, y })
  const tags = Array.from(host.querySelectorAll('span'))
  const sizes = tags.map((tag) => tag.getBoundingClientRect())
  const placed: DOMRect[] = []
  const gap = 4

  function place(index: number, points: DOMPoint[], size = false) {
    const xs = points.map((p) => p.x)
    const ys = points.map((p) => p.y)
    const left = Math.max(0, Math.min(...xs))
    const right = Math.min(view.width, Math.max(...xs))
    const top = Math.max(0, Math.min(...ys))
    const bottom = Math.min(view.height, Math.max(...ys))
    const tag = tags[index]
    if (right < left || bottom < top) {
      tag.style.visibility = 'hidden'
      return
    }
    const { width, height } = sizes[index]
    const x = (left + right - width) / 2
    const y = (top + bottom - height) / 2
    const above = top - height - gap
    const horizontal = right - left >= bottom - top
    const fits = horizontal ? right - left >= width + gap * 2 : bottom - top >= height + gap * 2
    const candidates: number[][] = []
    if (size) {
      candidates.push([x, above >= 0 ? above : top + gap])
    } else {
      if (fits) {
        candidates.push([x, y])
        if (horizontal) candidates.push([left + gap, y], [right - gap - width, y])
        else candidates.push([x, top + gap], [x, bottom - gap - height])
      }
      if (horizontal) candidates.push([x, above], [x, bottom + gap])
      else candidates.push([right + gap, y], [left - width - gap, y])
      // Tiny gaps can sit directly beneath the size badge.
      candidates.push(
        [x, y - height - gap],
        [x, y + height + gap],
        [x - width - gap, y],
        [x + width + gap, y]
      )
    }
    const options = candidates.map(
      ([u, v]) =>
        new DOMRect(
          Math.max(0, Math.min(u, view.width - width)),
          Math.max(0, Math.min(v, view.height - height)),
          width,
          height
        )
    )
    const rect = options.find((a) =>
      placed.every(
        (b) =>
          a.right + gap <= b.left ||
          b.right + gap <= a.left ||
          a.bottom + gap <= b.top ||
          b.bottom + gap <= a.top
      )
    )
    tag.style.visibility = rect ? 'visible' : 'hidden'
    if (!rect) return
    placed.push(rect)
    tag.style.transform = `translate(${rect.x}px, ${rect.y}px)`
  }

  const { x, y, width, height } = anchor
  place(
    lines.length,
    [point(x, y), point(x + width, y), point(x, y + height), point(x + width, y + height)],
    true
  )
  lines.forEach(([x1, y1, x2, y2], index) => place(index, [point(x1, y1), point(x2, y2)]))
}

export function MeasurementLabels({ canvas, anchor, target, dpi }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const lines = useMemo(
    () => (target ? spacing(anchor, target).lines.filter(([x, y, u, v]) => x !== u || y !== v) : []),
    [anchor, target]
  )
  const unit = dpi ? 'dp' : 'px'
  useLayoutEffect(() => {
    const host = ref.current!
    return observeCanvas(host, canvas, () => arrange(host, canvas, anchor, lines))
  }, [canvas, anchor, lines, dpi])
  return (
    <div className="inspect-measurements" role="group" aria-label="测量标注" ref={ref}>
      {lines.map(([x, y, u, v], index) => (
        <span key={index}>
          {lengthValue(Math.abs(u - x) + Math.abs(v - y), dpi)} {unit}
        </span>
      ))}
      <span className="measure-size">
        {lengthValue(anchor.width, dpi)} × {lengthValue(anchor.height, dpi)} {unit}
      </span>
    </div>
  )
}
