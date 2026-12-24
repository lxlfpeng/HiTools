import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { LogView } from './useLogLibrary'
import { marker, packageName, type Hit, type Incident, type LogRow } from './log'

export type Item = { row: LogRow; event?: Incident; folded?: boolean }
export type Jump = { id: number }
type Props = {
  anchor: LogView['anchor']
  marks: Set<string>
  items: Item[]
  compact: boolean
  wrap: boolean
  active: boolean
  theme: string
  hits: Map<number, Hit[]>
  words: string[]
  target: Jump | null
  following: boolean
  follow: (yes: boolean) => void
  toggle: (id: number) => void
  detail: (item: Item) => void
  menu: (e: MouseEvent, item: Item) => void
}
function paint(text: string, words: string[], hits?: Hit[]) {
  if (!words.length && !hits?.length) return text
  const ranges = hits?.map(([start, end]) => ({ start, end, color: 0 })) ?? []
  if (words.length) {
    const lower = text.toLowerCase()
    words.forEach((word, color) => {
      const key = word.toLowerCase()
      if (!key) return
      let start = lower.indexOf(key)
      while (start >= 0 && ranges.length < 256) {
        ranges.push({ start, end: start + key.length, color: color % 6 })
        start = lower.indexOf(key, start + key.length)
      }
    })
  }
  if (!ranges.length) return text
  const parts: ReactNode[] = []
  let cursor = 0
  for (const { start, end, color } of ranges.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (start < cursor || start === end) continue
    parts.push(
      text.slice(cursor, start),
      <mark key={start} data-color={color}>
        {text.slice(start, end)}
      </mark>
    )
    cursor = end
  }
  parts.push(text.slice(cursor))
  return parts
}
function indexAt(offsets: number[], y: number) {
  let lo = 0,
    hi = offsets.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (offsets[mid + 1] <= y) lo = mid + 1
    else hi = mid
  }
  return lo
}

// Measure only the visible rows, including soft wraps. Stable IDs survive buffer trimming.
export function LogList({
  anchor,
  marks,
  items,
  compact,
  wrap,
  active,
  theme,
  words,
  hits,
  following,
  follow,
  target,
  menu,
  toggle,
  detail
}: Props) {
  const viewport = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [size, resize] = useState({ w: 0, h: 480 })
  const [scroll, move] = useState(0)
  const heights = useMemo(() => new Map<number, number>(), [size.w, wrap, compact])
  const [revision, remeasure] = useState(0)
  const seen = useRef<Jump | null>(null)

  const offsets = useMemo(() => {
    const offsets = [0]
    for (const { row } of items) offsets.push(offsets[offsets.length - 1] + (heights.get(row.id) ?? 21))
    return offsets
  }, [items, heights, revision])
  const height = offsets[items.length]
  const position = following ? Math.max(0, height - size.h) : Math.min(scroll, height)
  const start = Math.max(0, indexAt(offsets, position) - 10)
  const end = Math.min(items.length, indexAt(offsets, position + size.h) + 12)
  useLayoutEffect(() => {
    const el = viewport.current!
    const observer = new ResizeObserver(() => {
      if (el.clientHeight) resize({ w: el.clientWidth, h: el.clientHeight })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = viewport.current!
    if (!active || !el.clientHeight) return
    if (heights.size > 12000) heights.clear()
    let dirty = false
    for (const node of list.current!.children) {
      const id = Number((node as HTMLElement).dataset.id)
      const h = (node as HTMLElement).offsetHeight
      if (h && h !== (heights.get(id) ?? 21)) {
        heights.set(id, h)
        dirty = true
      }
    }
    if (target && seen.current !== target) {
      const i = items.findIndex((item) => item.row.id === target.id)
      if (i >= 0) {
        el.scrollTop = Math.max(0, offsets[i] - Math.floor(size.h / 3))
        anchor.current = { id: target.id, offset: el.scrollTop - offsets[i] }
        seen.current = target
      }
    } else if (following) {
      el.scrollTop = el.scrollHeight
      anchor.current = null
    } else if (anchor.current) {
      const { id, offset } = anchor.current
      const i = items.findIndex((item) => item.row.id === id)
      if (i !== -1) el.scrollTop = offsets[i] + offset
      else if (items.length) anchor.current = null
    }
    if (dirty) remeasure((v) => v + 1)
    if (el.scrollTop !== scroll) move(el.scrollTop)
  }, [items, offsets, active, heights, following, target, size, scroll])
  return (
    <div
      className={
        'adb-log luna-logcat luna-logcat-theme-' + theme + (wrap ? ' luna-logcat-wrap-long-lines' : '')
      }
    >
      <div
        className="luna-virtual-list"
        ref={viewport}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget
          const top = el.scrollTop
          const bottom = el.scrollHeight - top - el.clientHeight < 3
          if (!el.clientHeight) return
          if (top !== scroll) {
            follow(bottom)
            const i = indexAt(offsets, top)
            anchor.current = items[i] ? { id: items[i].row.id, offset: top - offsets[i] } : null
            move(top)
          }
        }}
        onWheel={(e) => {
          if (
            e.deltaY > 0 &&
            e.currentTarget.scrollTop + e.currentTarget.clientHeight >= e.currentTarget.scrollHeight - 2
          )
            follow(true)
        }}
      >
        <div style={{ height, position: 'relative' }}>
          <div className="luna-virtual-list-items" ref={list} style={{ top: offsets[start] }}>
            {items.slice(start, end).map((item) => {
              const { row: r, event, folded } = item
              const pkg = packageName(r)
              const fatal = r.level === 'F'
              const badge = event && event.rows[0].id === r.id
              const count = badge
                ? event.rows.reduce((n, entry) => n + entry.message.trimEnd().split('\n').length, 0)
                : 0
              return (
                <div
                  key={r.id}
                  data-id={r.id}
                  className={
                    'luna-logcat-entry luna-logcat-' +
                    (fatal ? 'E' : r.level) +
                    (target?.id === r.id ? ' log-current' : '')
                  }
                  onDoubleClick={() => detail(item)}
                  onContextMenu={(e) => menu(e, item)}
                >
                  <span className="luna-logcat-date">
                    {marks.size > 0 && marks.has(marker(r)) && <b title="已收藏">★ </b>}
                    {compact ? r.stamp.slice(6) : r.stamp}
                  </span>
                  {!compact && (
                    <>
                      <span className="luna-logcat-pid">{r.pid && r.pid + '-' + r.tid}</span>
                      <span title={r.tag} className="luna-logcat-tag">
                        {paint(r.tag, words)}
                      </span>
                      <span title={pkg} className="luna-logcat-package">
                        {paint(pkg, words)}
                      </span>
                    </>
                  )}
                  <span className="luna-logcat-priority">{r.level}</span>
                  {badge && (
                    <button
                      className="log-badge"
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={() => (count <= 1 ? detail(item) : toggle(r.id))}
                      aria-label={
                        count > 1
                          ? (folded ? '展开 ' : '折叠 ') + event.kind + ' 堆栈'
                          : '查看 ' + event.kind + ' 异常'
                      }
                    >
                      {event.kind}
                      {count > 1 ? (folded ? ' ▸ ' : ' ▾ ') + count : ''}
                    </button>
                  )}
                  <span className="luna-logcat-message">
                    {fatal ? '[FATAL] ' : ''}
                    {paint(folded ? r.message.split('\n', 1)[0] : r.message, words, hits.get(r.id))}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
