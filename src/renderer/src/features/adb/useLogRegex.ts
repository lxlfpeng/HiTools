import { useEffect, useRef, useState } from 'react'
import type { Hit, LogRow } from './log'

const empty = new Map<number, Hit[]>()
// A user expression may backtrack indefinitely. Never execute it on the UI thread.
// Keep a single batch in flight, then catch up with the newest bounded buffer.
export function useLogRegex(pattern: string, rows: LogRow[], source: unknown, highlight: string) {
  const key = pattern ? 'r' + pattern : highlight ? 'h' + highlight : ''
  const latest = useRef(rows)
  const send = useRef<() => void>(() => {})
  const [state, set] = useState({ pattern: '', hits: empty, error: '' })
  useEffect(() => {
    if (!key) {
      set({ pattern: '', hits: empty, error: '' })
      return
    }
    let busy = false,
      closed = false,
      until = -1,
      checked = false,
      timer: number
    const worker = new Worker(new URL('./logRegex.worker.ts', import.meta.url), { type: 'module' })
    const hits = new Map<number, Hit[]>()
    function stop() {
      closed = true
      clearTimeout(timer)
      worker.terminate()
      send.current = () => {}
    }
    function fail(error: string) {
      if (closed) return
      stop()
      set({ pattern: key, hits: empty, error })
    }
    function next() {
      if (busy || closed) return
      const list = latest.current
      let low = 0,
        high = list.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (list[mid].id > until) high = mid
        else low = mid + 1
      }
      const at = low === list.length ? -1 : low
      if (at < 0 && checked) return
      const batch = at < 0 ? [] : list.slice(at, at + 500).map((r) => [r.id, pattern ? r.message : r.raw])
      checked = true
      until = at < 0 ? -1 : list[at + batch.length - 1].id
      busy = true
      worker.postMessage({ pattern, highlight, batch })
      timer = window.setTimeout(
        () => fail(pattern ? '正则匹配超时，请简化表达式' : '高亮匹配超时，请减少关键词'),
        1800
      )
    }
    worker.onmessage = ({ data }) => {
      if (closed) return
      clearTimeout(timer)
      if (data.error) return fail(data.error)
      for (const [id, ranges] of data.result) hits.set(id, ranges)
      const start = latest.current[0]?.id ?? Infinity
      for (const id of hits.keys()) {
        if (id >= start) break
        hits.delete(id)
      }
      busy = false
      if ((latest.current.at(-1)?.id ?? -1) <= until) set({ pattern: key, hits: new Map(hits), error: '' })
      next()
    }
    worker.onerror = () => fail('无法启动正则匹配')
    send.current = next
    return stop
  }, [key, source])
  useEffect(() => {
    latest.current = rows
    send.current()
  }, [rows, key, source])
  return state.pattern === key ? state : { pattern, hits: empty, error: '' }
}
