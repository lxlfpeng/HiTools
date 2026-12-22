import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'

const overscan = 5

interface Props {
  label: string
  className: string
  count: number
  rowHeight: number
  header?: ReactNode
  empty?: ReactNode
  onWidthChange?: (width: number) => void
  hidden?: boolean
  revealIndex?: number
  children: (index: number) => ReactElement
}

// The spacer gives the native scrollbar its full range. The optional summary
// scrolls with the rows and can change height when the window is resized.
export function VirtualList({
  label,
  className,
  count,
  rowHeight,
  header,
  empty,
  onWidthChange,
  hidden,
  revealIndex = -1,
  children
}: Props) {
  const viewport = useRef<HTMLElement>(null)
  const summary = useRef<HTMLDivElement>(null)
  const [first, setFirst] = useState(0)
  const [page, setPage] = useState(1)

  useLayoutEffect(() => {
    const el = viewport.current!
    const head = summary.current!
    function scroll() {
      setFirst(Math.max(0, Math.floor((el.scrollTop - head.offsetHeight) / rowHeight)))
    }
    function resize() {
      if (!el.clientHeight) return
      onWidthChange?.(head.clientWidth)
      setPage(Math.ceil(el.clientHeight / rowHeight))
      scroll()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    observer.observe(head)
    el.addEventListener('scroll', scroll)
    resize()
    return () => {
      el.removeEventListener('scroll', scroll)
      observer.disconnect()
    }
  }, [rowHeight, onWidthChange])

  useLayoutEffect(() => {
    if (revealIndex < 0) return
    const el = viewport.current!
    const offset = summary.current!.offsetHeight
    const top = offset + revealIndex * rowHeight
    if (top < el.scrollTop || top + rowHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = top - (el.clientHeight - rowHeight) / 2
      setFirst(Math.max(0, Math.floor((el.scrollTop - offset) / rowHeight)))
    }
  }, [revealIndex, rowHeight])

  const start = Math.max(0, Math.min(first, count - page) - overscan)
  const end = Math.min(count, start + page + 2 * overscan + 1)
  const rows = []
  for (let i = start; i < end; i++) {
    const row = children(i)
    rows.push(
      <div
        key={row.key}
        role="listitem"
        aria-posinset={i + 1}
        aria-setsize={count}
        style={{ height: rowHeight }}
      >
        {row}
      </div>
    )
  }
  return (
    <section ref={viewport} className={className} aria-label={label} hidden={hidden} tabIndex={0}>
      <div ref={summary} className="stat-summary">
        {header}
      </div>
      {count ? (
        <div
          className="stat-rows"
          role="list"
          style={{ height: count * rowHeight, paddingTop: start * rowHeight }}
        >
          {rows}
        </div>
      ) : (
        empty
      )}
    </section>
  )
}
