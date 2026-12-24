import { useLayoutEffect, useRef, type PointerEvent } from 'react'

type DragItem<T> = { container: HTMLElement; value: T }

type DragSelection<T> = {
  list: boolean
  locked: boolean
  content: readonly unknown[]
  getItems: () => DragItem<T>[]
  getSelection: () => T[]
  select: (next: T[]) => void
}

// Both Luna views scroll inside the host. Snapshot their display order only
// after crossing the drag threshold so a normal click needs no layout scan.
export function useDragSelection<T>({
  list,
  locked,
  content,
  getItems,
  getSelection,
  select
}: DragSelection<T>) {
  const dragged = useRef(false)
  const cancelDrag = useRef<() => void>(undefined)
  useLayoutEffect(() => () => cancelDrag.current?.(), [content, list, locked])

  function startDrag(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || locked || !e.isPrimary) return
    cancelDrag.current?.()
    dragged.current = false
    const host = e.currentTarget
    const scroll = host.querySelector<HTMLElement>(
      list ? '.luna-data-grid-data-container' : '.luna-icon-list'
    )!
    if (!scroll.contains(e.target as Element)) return
    const bounds = scroll.getBoundingClientRect()
    if (e.clientX >= bounds.left + scroll.clientWidth || e.clientY >= bounds.top + scroll.clientHeight) return
    host.focus({ preventScroll: true })
    const selection = getSelection()
    const keep = new Set(e.ctrlKey || e.metaKey || e.shiftKey ? selection : [])
    const origin = host.getBoundingClientRect()
    const startX = e.clientX - bounds.left
    const startY = e.clientY - bounds.top + scroll.scrollTop
    const box = document.createElement('div')
    box.className = 'device-selection-box'
    let x = e.clientX,
      y = e.clientY,
      frame = 0
    let rects: DOMRect[] = []
    let items: DragItem<T>[] = []
    let previous = selection
    function draw() {
      const endX = Math.max(0, Math.min(scroll.clientWidth, x - bounds.left))
      const endY = Math.max(0, Math.min(scroll.clientHeight, y - bounds.top)) + scroll.scrollTop
      const left = Math.min(startX, endX),
        right = Math.max(startX, endX)
      const top = Math.min(startY, endY),
        bottom = Math.max(startY, endY)
      const visibleTop = Math.max(0, top - scroll.scrollTop)
      const visibleBottom = Math.min(bottom - scroll.scrollTop, scroll.clientHeight)
      Object.assign(box.style, {
        left: bounds.left - origin.left + left + 'px',
        top: bounds.top - origin.top + visibleTop + 'px',
        width: Math.max(1, right - left) + 'px',
        height: Math.max(1, visibleBottom - visibleTop) + 'px'
      })
      const next = items
        .filter(({ value }, i) => {
          if (keep.has(value)) return true
          // Virtual grid rows use the same fixed height as .device-list in files.scss.
          if (list) return i * 20 < bottom && (i + 1) * 20 > top
          const rect = rects[i]
          return rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top
        })
        .map(({ value }) => value)
      if (next.length !== previous.length || next.some((row, i) => row !== previous[i])) {
        previous = next
        select(next)
      }
    }
    function tick() {
      frame = 0
      const delta = y < bounds.top + 16 ? -12 : y > bounds.bottom - 16 ? 12 : 0
      const before = scroll.scrollTop
      scroll.scrollTop += delta
      draw()
      if (before !== scroll.scrollTop) frame = requestAnimationFrame(tick)
    }
    function move(event: globalThis.PointerEvent) {
      if (event.pointerId !== e.pointerId) return
      x = event.clientX
      y = event.clientY
      if (!dragged.current) {
        if (Math.hypot(x - e.clientX, y - e.clientY) < 4) return
        dragged.current = true
        items = getItems()
        if (!list)
          rects = items.map(({ container }) => {
            const rect = container.getBoundingClientRect()
            return new DOMRect(
              rect.left - bounds.left,
              rect.top - bounds.top + scroll.scrollTop,
              rect.width,
              rect.height
            )
          })
        host.parentElement!.append(box)
      }
      if (!frame) frame = requestAnimationFrame(tick)
    }
    function stop() {
      cancelAnimationFrame(frame)
      box.remove()
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
      cancelDrag.current = undefined
    }
    function finish(event: globalThis.PointerEvent) {
      if (event.pointerId !== e.pointerId) return
      if (dragged.current) {
        x = event.clientX
        y = event.clientY
        draw()
      }
      stop()
    }
    cancelDrag.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
  }
  return { startDrag, dragged, cancelDrag }
}
