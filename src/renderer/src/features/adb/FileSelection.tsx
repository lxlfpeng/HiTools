import { useLayoutEffect, useRef, type PointerEvent } from 'react'
import FileList, { type IFile } from 'luna-file-list'
import type { Entry } from '../../../../shared/adb'

FileList.i18n.locale('zh-CN')

type FileItem = IFile & { entry: Entry }
type FileNode = { container: HTMLElement; data: { file: FileItem } }

// Luna FileList only exposes single selection. Its two backing collections include
// the offscreen rows and, unlike the input files, follow header sorting in place.
function displayItems(widget: FileList, list: boolean): FileNode[] {
  const views = widget as unknown as {
    dataGrid: { displayNodes: FileNode[] }
    iconList: { displayIcons: FileNode[] }
  }
  return list ? views.dataGrid.displayNodes : views.iconList.displayIcons
}

type Props = {
  theme: string
  list: boolean
  files: FileItem[]
  selection: Entry[]
  select: (rows: Entry[]) => void
  open: (row: Entry) => void
  menu: (event: MouseEvent, rows: Entry[]) => void
  locked: boolean
}

export function FileSelection({ theme, list, files, selection, select, open, menu, locked }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const widget = useRef<FileList>(null)
  const items = useRef<FileNode[]>([])
  const byElement = useRef(new Map<HTMLElement, Entry>())
  const anchor = useRef('')
  const dragged = useRef(false)
  const cancelDrag = useRef<() => void>(undefined)

  useLayoutEffect(() => {
    const view = new FileList(root.current!, {
      listView: list,
      files: [],
      columns: ['name', 'mode', 'mtime', 'type', 'size']
    })
    widget.current = view
    return () => view.destroy()
  }, [list])
  useLayoutEffect(() => {
    widget.current!.setOption('theme', theme)
  }, [theme, list])
  useLayoutEffect(() => {
    const view = widget.current!
    view.setOption('files', files)
    items.current = displayItems(view, list)
    const map = byElement.current
    map.clear()
    for (const { container, data } of items.current) {
      map.set(container, data.file.entry)
      container.setAttribute('role', 'option')
    }
    if (!files.some((f) => f.entry.name === anchor.current)) anchor.current = ''
  }, [files, list])
  useLayoutEffect(() => {
    const names = new Set(selection.map((row) => row.name))
    const active = list ? 'luna-data-grid-selected' : 'luna-icon-list-selected'
    if (!names.size) anchor.current = ''
    for (const [element, row] of byElement.current) {
      const selected = names.has(row.name)
      if (element.getAttribute('aria-selected') === String(selected)) continue
      element.setAttribute('aria-selected', String(selected))
      element.classList.toggle(active, selected)
    }
  }, [files, list, selection])
  useLayoutEffect(() => () => cancelDrag.current?.(), [files, list, locked])

  const ordered = () => items.current.map((node) => node.data.file.entry)
  function rowFor(target: EventTarget) {
    const element = (target as Element).closest<HTMLElement>('.luna-icon-list-item, .luna-data-grid-node')
    return element ? byElement.current.get(element) : undefined
  }
  function pick(row: Entry | undefined, event: React.MouseEvent) {
    if (!row) return select([])
    const add = event.metaKey || event.ctrlKey
    if (!add && !event.shiftKey) {
      anchor.current = row.name
      return select([row])
    }
    const names = new Set(add ? selection.map((item) => item.name) : [])
    const rows = ordered()
    const start = rows.findIndex((item) => item.name === anchor.current)
    if (event.shiftKey && start >= 0) {
      const end = rows.indexOf(row)
      for (const item of rows.slice(Math.min(start, end), Math.max(start, end) + 1)) names.add(item.name)
    } else {
      if (names.has(row.name)) names.delete(row.name)
      else names.add(row.name)
      anchor.current = row.name
    }
    select(rows.filter((item) => names.has(item.name)))
  }
  function startDrag(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || locked || !e.isPrimary) return
    dragged.current = false
    const host = e.currentTarget
    const scroll = host.querySelector<HTMLElement>(
      list ? '.luna-data-grid-data-container' : '.luna-icon-list'
    )!
    if (!scroll.contains(e.target as Element)) return
    const bounds = scroll.getBoundingClientRect()
    if (e.clientX >= bounds.left + scroll.clientWidth || e.clientY >= bounds.top + scroll.clientHeight) return
    host.focus({ preventScroll: true })
    const keep = new Set(e.ctrlKey || e.metaKey || e.shiftKey ? selection.map((row) => row.name) : [])
    const origin = host.getBoundingClientRect()
    const startX = e.clientX - bounds.left
    const startY = e.clientY - bounds.top + scroll.scrollTop
    const box = document.createElement('div')
    box.className = 'file-selection-box'
    let x = e.clientX,
      y = e.clientY,
      frame = 0
    let rects: DOMRect[] = []
    let previous: Entry[] = selection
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
      const next = items.current
        .filter(({ data }, i) => {
          if (keep.has(data.file.entry.name)) return true
          // Virtual grid rows use the same fixed height as .device-list in files.scss.
          if (list) return i * 20 < bottom && (i + 1) * 20 > top
          const rect = rects[i]
          return rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top
        })
        .map(({ data }) => data.file.entry)
      if (next.length !== previous.length || next.some((row, i) => row !== previous[i])) {
        previous = next
        anchor.current = next[0]?.name || ''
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
        if (!list)
          rects = items.current.map(({ container }) => {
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
  return (
    <div
      ref={root}
      role="listbox"
      aria-label="设备文件"
      aria-multiselectable="true"
      tabIndex={0}
      onPointerDownCapture={startDrag}
      onDragStartCapture={(e) => e.preventDefault()}
      onClickCapture={(e) => {
        if ((e.target as Element).closest('.luna-data-grid-header-container, .luna-data-grid-resizer')) return
        e.stopPropagation()
        if (!locked && !dragged.current) pick(rowFor(e.target), e)
      }}
      onDoubleClickCapture={(e) => {
        e.stopPropagation()
        const row = rowFor(e.target)
        if (row && !dragged.current && !e.shiftKey && !e.metaKey && !e.ctrlKey) open(row)
      }}
      onContextMenuCapture={(e) => {
        if ((e.target as Element).closest('.luna-data-grid-header-container')) return
        e.preventDefault()
        e.stopPropagation()
        if (locked) return
        const row = rowFor(e.target)
        const rows = row && selection.some((item) => item.name === row.name) ? selection : row ? [row] : []
        if (rows !== selection) anchor.current = row?.name || ''
        menu(e.nativeEvent, rows)
      }}
      onKeyDownCapture={(e) => {
        if (locked) return
        if (e.key === 'Escape') {
          cancelDrag.current?.()
          select([])
        } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
          e.preventDefault()
          e.stopPropagation()
          select(ordered())
        }
      }}
    />
  )
}
