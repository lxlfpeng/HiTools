import { clipboardText, copyText } from './clipboard'
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { displayValue, type JsonNode } from '../formatJson'

const height = 20,
  header = 25
type Interval = [number, number]
const empty = { anchor: -1, cursor: -1, ranges: [] as Interval[] }

// Keep ranges in display order without allocating a set of every selected
// row when Shift+End spans a large virtualized table.
function toggleRow(ranges: Interval[], row: number): Interval[] {
  const next = [...ranges]
  const i = ranges.findIndex(([, end]) => end >= row)
  if (i < 0) next.push([row, row])
  else {
    const [start, end] = ranges[i]
    if (row < start) next.splice(i, 0, [row, row])
    else {
      next.splice(i, 1)
      if (row < end) next.splice(i, 0, [row + 1, end])
      if (row > start) next.splice(i, 0, [start, row - 1])
    }
  }
  return next
}

function cell(node: JsonNode, column: number) {
  return column === 0 ? node.key : displayValue(node)
}
export function singleLine(text: string) {
  return text.replace(/\r\n|[\r\n\u2028\u2029]/g, ' ')
}

export function NodeTable({ paths, viewport }: { paths?: ReadonlySet<JsonNode>; viewport: number }) {
  const selected = paths?.values().next().value
  const table = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState(0)
  const [selection, setSelection] = useState(empty)
  const { cursor, ranges } = selection
  const [columns, setColumns] = useState([105, 160])
  const [order, setOrder] = useState([0, 1])
  const drag = useRef<number | null>(null)
  const column = useRef(0)
  const rowDrag = useRef<{ pointer: number; y: number; frame?: number } | null>(null)
  const detail = selected ? (selected.children.length ? selected.children : [selected]) : []
  const first = Math.max(0, Math.floor(scroll / height) - 4)
  const page = Math.max(1, Math.floor((viewport - header) / height))
  const end = Math.min(detail.length, first + page + 10)
  useLayoutEffect(() => {
    const el = table.current!
    el.scrollTop = el.scrollLeft = 0
    column.current = 0
    setScroll(0)
    setSelection(empty)
    if (!selected) return endDrag
    const sample = detail.slice(0, 80)
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.font = getComputedStyle(el).font
    setColumns(
      [0, 1].map((i) =>
        Math.max(100, ...sample.map((n) => ctx.measureText(singleLine(cell(n, i))).width + 12))
      )
    )
    return endDrag
  }, [paths])
  function selectRow(row: number, extend: boolean, toggle = false) {
    setSelection((before) => {
      const anchor = extend && before.anchor >= 0 ? before.anchor : row
      if (
        extend &&
        row === before.cursor &&
        before.ranges.length === 1 &&
        before.ranges[0][0] === Math.min(anchor, row) &&
        before.ranges[0][1] === Math.max(anchor, row)
      )
        return before
      return {
        anchor,
        cursor: row,
        ranges:
          toggle && !extend ? toggleRow(before.ranges, row) : [[Math.min(anchor, row), Math.max(anchor, row)]]
      }
    })
  }
  function endDrag() {
    const gesture = rowDrag.current
    if (gesture?.frame !== undefined) cancelAnimationFrame(gesture.frame)
    rowDrag.current = null
  }
  function beginDrag(event: PointerEvent<HTMLTableRowElement>, row: number) {
    if (event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    const el = table.current!
    el.focus({ preventScroll: true })
    column.current = (event.target as HTMLElement).closest('td')?.cellIndex ?? 0
    selectRow(row, event.shiftKey, event.ctrlKey || event.metaKey)
    // Capture on the viewport: virtual rows can disappear during a long drag.
    el.setPointerCapture(event.pointerId)
    rowDrag.current = { pointer: event.pointerId, y: event.clientY }
  }
  function extendDrag() {
    const gesture = rowDrag.current
    const el = table.current
    if (!gesture || !el) return
    gesture.frame = undefined
    const y = gesture.y - el.getBoundingClientRect().top - el.clientTop
    const edge = Math.max(header, Math.min(el.clientHeight - 1, y))
    if (edge !== y) {
      const before = el.scrollTop
      el.scrollTop += Math.sign(y - edge) * height
      if (before !== el.scrollTop) gesture.frame = requestAnimationFrame(extendDrag)
    }
    const index = Math.floor((el.scrollTop + edge - header) / height)
    selectRow(Math.min(detail.length - 1, Math.max(0, index)), true)
  }
  function revealColumn(index: number) {
    const el = table.current!
    column.current = index
    const left = index === 0 ? 0 : columns[order[0]]
    const width = columns[order[index]]
    if (left < el.scrollLeft || width > el.clientWidth) el.scrollLeft = left
    else if (left + width > el.scrollLeft + el.clientWidth) el.scrollLeft = left + width - el.clientWidth
  }
  function copyRows() {
    if (!ranges.length) return
    const lines = []
    for (const [start, end] of ranges)
      for (let row = start; row <= end; row++) lines.push(order.map((i) => cell(detail[row], i)).join('\t'))
    return lines.join('\n')
  }
  function revealCell(index: number, col: number) {
    revealColumn(col)
    const el = table.current!
    if (index * height < el.scrollTop) el.scrollTop = index * height
    else if ((index + 1) * height + header > el.scrollTop + el.clientHeight)
      el.scrollTop = (index + 1) * height + header - el.clientHeight
    setScroll(el.scrollTop)
  }
  // JTable traverses the selected rows when more than one is selected.
  // Enter is column-major, Tab is row-major. Neither extends the selection.
  function traverse(byRow: boolean, reverse: boolean) {
    const multi = ranges.length > 1 || (ranges.length === 1 && ranges[0][0] !== ranges[0][1])
    const rows: Interval[] = multi ? ranges : [[0, detail.length - 1]]
    let row = cursor
    let col = column.current
    const step = reverse ? -1 : 1
    if (row < 0) {
      row = reverse ? detail.length - 1 : 0
      col = reverse ? 1 : 0
    } else {
      if (!byRow) col += step
      if (byRow || col < 0 || col > 1) {
        const next = reverse ? rows.findLast(([a]) => a < row) : rows.find(([, b]) => b > row)
        if (next) row = reverse ? Math.min(row - 1, next[1]) : Math.max(row + 1, next[0])
        else {
          row = reverse ? rows[rows.length - 1][1] : rows[0][0]
          if (byRow) col = 1 - col
        }
        if (!byRow) col = reverse ? 1 : 0
      }
    }
    if (multi) setSelection({ ...selection, cursor: row })
    else selectRow(row, false)
    revealCell(row, col)
  }
  function keys(e: KeyboardEvent) {
    if (!detail.length) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      setSelection({ ...selection, ranges: [[0, detail.length - 1]] })
      return
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault()
      traverse(e.key === 'Enter', e.shiftKey)
      return
    }
    if ((window.desktop.platform === 'darwin' ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'c') {
      e.preventDefault()
      const text = copyRows()
      if (text !== undefined) void copyText(text)
      return
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      if (cursor >= 0 && !e.shiftKey) selectRow(cursor, false)
      revealColumn(e.key === 'ArrowLeft' ? 0 : 1)
      return
    }
    if ((e.key === 'Home' || e.key === 'End') && !e.shiftKey) {
      e.preventDefault()
      if (window.desktop.platform === 'darwin') return
      if (!e.ctrlKey) {
        revealColumn(e.key === 'Home' ? 0 : 1)
        return
      }
    }
    const next: Record<string, number> = {
      ArrowDown: cursor + 1,
      ArrowUp: cursor - 1,
      Home: 0,
      End: detail.length - 1,
      PageDown: cursor + page,
      PageUp: cursor - page
    }
    if (!Object.hasOwn(next, e.key)) return
    e.preventDefault()
    const index = Math.max(0, Math.min(detail.length - 1, next[e.key]))
    selectRow(index, e.shiftKey)
    revealCell(index, column.current)
  }
  return (
    <div
      className="node-table"
      tabIndex={0}
      ref={table}
      onKeyDown={keys}
      onPointerMove={(event) => {
        const gesture = rowDrag.current
        if (gesture?.pointer !== event.pointerId) return
        gesture.y = event.clientY
        if (gesture.frame === undefined) extendDrag()
      }}
      onLostPointerCapture={endDrag}
      onPointerCancel={endDrag}
      onCopy={(e) => {
        const text = copyRows()
        if (text === undefined) return
        e.preventDefault()
        e.clipboardData.setData('text/plain', clipboardText(text))
      }}
      onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
    >
      <table style={{ width: columns[0] + columns[1] }}>
        <thead>
          <tr>
            {order.map((i) => (
              <th
                key={i}
                style={{ width: columns[i] }}
                onPointerDown={(e) => {
                  if (e.button === 0) drag.current = i
                }}
                onPointerUp={() => {
                  if (drag.current != null && drag.current !== i) setOrder([...order].reverse())
                  drag.current = null
                }}
                onPointerCancel={() => {
                  drag.current = null
                }}
              >
                {i === 0 ? 'key' : 'value'}
                <span
                  onPointerDown={(e) => {
                    e.stopPropagation()
                    drag.current = null
                    e.currentTarget.setPointerCapture(e.pointerId)
                  }}
                  onPointerMove={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId))
                      setColumns((prev) => prev.map((v, j) => (j === i ? Math.max(30, v + e.movementX) : v)))
                  }}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {first > 0 && <tr aria-hidden style={{ height: first * height }} />}
          {detail.slice(first, end).map((node, index) => (
            <tr
              key={node.from}
              aria-selected={ranges.some(([a, b]) => first + index >= a && first + index <= b)}
              onPointerDown={(event) => beginDrag(event, first + index)}
            >
              {order.map((i) => (
                <td key={i}>{singleLine(cell(node, i))}</td>
              ))}
            </tr>
          ))}
          {end < detail.length && <tr aria-hidden style={{ height: (detail.length - end) * height }} />}
        </tbody>
      </table>
    </div>
  )
}
