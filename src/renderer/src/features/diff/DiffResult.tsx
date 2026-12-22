import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Copy } from '../shared'
import type { Comparison } from './compare.worker'
import { visibleRows } from './json'
import type { Line, Side } from './model'

const rowHeight = 24
function content(line: Line) {
  if (line.first === undefined) return line.text
  const parts: ReactNode[] = [line.text.slice(0, line.first), <span key="anchor" className="diff-anchor" />]
  let start = line.first
  for (const [from, to] of line.spans ?? []) {
    parts.push(line.text.slice(start, from), <mark key={from}>{line.text.slice(from, to)}</mark>)
    start = to
  }
  parts.push(line.text.slice(start))
  return parts
}

interface Props {
  result: Comparison
  left: string
  right: string
  unordered: boolean
  normalized: boolean
}
export function DiffResult({ result, left, right, unordered, normalized }: Props) {
  const tree = 'root' in result ? result : null
  const { changes, counts } = result
  const [index, setIndex] = useState(0)
  const [folded, fold] = useState(new Set<number>())
  const [only, filter] = useState(false)
  const rows = useMemo(
    () => ('rows' in result ? result.rows : visibleRows(result.root, folded, only)),
    [result, folded, only]
  )
  const current = changes[index]
  const [target, locate] = useState<{ id: number } | null>(current ?? null)
  const panes = useRef<Record<Side, HTMLDivElement | null>>({ left: null, right: null })
  const [top, setTop] = useState(0)
  const [height, setHeight] = useState(0)

  function navigate(step: number) {
    const next = (index + step + changes.length) % changes.length
    const change = changes[next]
    if (tree && folded.size) {
      const open = new Set(folded)
      for (let id = tree.parents[change.id]; id >= 0; id = tree.parents[id]) open.delete(id)
      fold(open)
    }
    setIndex(next)
    locate({ id: change.id })
  }
  function toggle(id: number) {
    const next = new Set(folded)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    fold(next)
    locate({ id })
  }
  useLayoutEffect(() => {
    const element = panes.current.left!
    const size = new ResizeObserver(() => setHeight(element.clientHeight))
    size.observe(element)
    return () => size.disconnect()
  }, [])
  // Both panes render the same window of aligned rows, with independent horizontal scroll.
  useLayoutEffect(() => {
    if (!target || !height) return
    const at = rows.findIndex((row) => row.id === target.id)
    if (at < 0) return
    const y = Math.min(
      Math.max(0, rows.length * rowHeight - height),
      Math.max(0, at * rowHeight - Math.floor(height / 2))
    )
    if (y !== top) {
      setTop(y)
      return
    }
    for (const pane of Object.values(panes.current)) {
      pane!.scrollTop = y
      const anchor = pane!.querySelector<HTMLElement>('[data-id="' + target.id + '"] .diff-anchor')
      if (anchor) pane!.scrollLeft = Math.max(0, anchor.offsetLeft - pane!.clientWidth / 2)
      else pane!.scrollLeft = 0
    }
    locate(null)
  }, [target, rows, height, top])
  const start = Math.max(0, Math.floor(top / rowHeight) - 10)
  const visible = rows.slice(start, start + Math.ceil(height / rowHeight) + 22)
  function pane(side: Side, title: string, source: string) {
    return (
      <div className="flat-column">
        <div className="flat-row">
          <b>{title}</b>
          <span className="space muted" title={current?.[side]}>
            {current?.[side]}
          </span>
          <Copy value={source} label="复制原文" />
        </div>
        <div
          className="diff-scroll"
          aria-label={title + '对比结果'}
          tabIndex={0}
          ref={(el) => {
            panes.current[side] = el
          }}
          onScroll={(e) => {
            const y = e.currentTarget.scrollTop
            const other = panes.current[side === 'left' ? 'right' : 'left']!
            if (other.scrollTop !== y) other.scrollTop = y
            setTop(y)
          }}
        >
          <div style={{ height: rows.length * rowHeight, paddingTop: start * rowHeight }}>
            {visible.map((row, i) => {
              const line = row[side]
              const kind = !line
                ? 'gap'
                : !tree && row.kind === 'modified'
                  ? side === 'left'
                    ? 'removed'
                    : 'added'
                  : row.kind
              return (
                <div
                  key={start + i}
                  data-id={row.id}
                  className={'diff-line ' + kind + (current?.id === row.id ? ' current' : '')}
                  style={{ height: rowHeight }}
                >
                  <span className="diff-number">
                    {line?.number}
                    {tree && row.foldable && (
                      <button
                        title={folded.has(row.id) ? '展开' : '收起'}
                        aria-expanded={!folded.has(row.id)}
                        onClick={() => toggle(row.id)}
                      >
                        {folded.has(row.id) ? '▶' : '▼'}
                      </button>
                    )}
                  </span>
                  {line && content(line)}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    )
  }
  const hint = tree ? (unordered ? '（忽略数组顺序）' : '') : normalized ? '（按当前选项）' : ''
  return (
    <>
      <div className="flat-toolbar">
        <button disabled={!current} onClick={() => navigate(-1)}>
          上一处
        </button>
        <span>
          {current ? index + 1 : 0} / {changes.length}
        </span>
        <button disabled={!current} onClick={() => navigate(1)}>
          下一处
        </button>
        {tree && (
          <>
            <i />
            <label>
              <input
                type="checkbox"
                disabled={!current}
                checked={only}
                onChange={() => {
                  filter(!only)
                  navigate(0)
                }}
              />
              仅显示差异
            </label>
            <button
              disabled={!tree.branches.length}
              onClick={() => {
                fold(new Set())
                locate(current ? { id: current.id } : null)
              }}
            >
              全部展开
            </button>
            <button
              disabled={!tree.branches.length}
              onClick={() => {
                fold(new Set(tree.branches))
                locate({ id: tree.root.id })
              }}
            >
              全部收起
            </button>
          </>
        )}
        <i />
        <span role="status" className={current ? 'muted' : 'success'}>
          {current
            ? '新增 ' + counts.added + '　删除 ' + counts.removed + '　修改 ' + counts.modified
            : tree
              ? 'JSON 内容一致'
              : '两侧内容一致'}
          {hint}
        </span>
      </div>
      <div className="diff-panes">
        {pane('left', '原始文本', left)}
        {pane('right', '新版文本', right)}
      </div>
    </>
  )
}
