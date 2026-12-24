import { createContext, useEffect, useRef, useMemo, useState } from 'react'
import { defaults, marker, type Incident, type LogRow } from './log'

const key = 'adb.log.favorites'
function read(): LogRow[] {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]')
    const unique = new Map<string, LogRow>()
    for (const r of saved) unique.set(marker(r), r)
    return Array.from(unique.values(), (r, id) => ({ ...r, id, date: new Date(r.date) }))
  } catch {
    return []
  }
}
export function logView() {
  return {
    icon: undefined as { key: string; url: string } | undefined,
    link: undefined as object | undefined,
    compact: false,
    filter: defaults,
    following: true,
    anchor: { current: null as { id: number; offset: number } | null },
    toggled: new Set<number>()
  }
}
export type LogView = ReturnType<typeof logView>
export const LogLibrary = createContext<ReturnType<typeof useLogLibrary> | null>(null)
export function useLogLibrary() {
  const [file, setFile] = useState<{
    name: string
    rows: LogRow[]
    events: Incident[]
    view: LogView
    key: number
  }>()
  const [starView] = useState(logView)
  const worker = useRef<Worker | null>(null)
  const seq = useRef(0)
  const [loading, busy] = useState(false)
  useEffect(() => () => worker.current?.terminate(), [])
  const [favorites, setFavorites] = useState(read)
  const [starred, setStarred] = useState(false)
  const [error, fail] = useState('')
  const marks = useMemo(() => new Set(favorites.map(marker)), [favorites])
  function toggle(row: LogRow) {
    const id = marker(row)
    const next = marks.has(id) ? favorites.filter((r) => marker(r) !== id) : [...favorites, row]
    try {
      const data = JSON.stringify(next)
      if (data.length > 1024 * 1024) throw new Error()
      localStorage.setItem(key, data)
      setFavorites(next.map((r, i) => ({ ...r, id: i })))
      fail('')
    } catch {
      fail('收藏空间不足，请先移除部分收藏')
    }
  }
  function stop() {
    worker.current?.terminate()
    worker.current = null
    busy(false)
  }
  function open(input: File) {
    stop()
    fail('')
    if (input.size > 16 * 1024 * 1024) return fail('文件超过 16 MB，请分段导入')
    const task = new Worker(new URL('./logImport.worker.ts', import.meta.url), { type: 'module' })
    worker.current = task
    busy(true)
    const rows: LogRow[] = []
    task.onmessage = ({ data }) => {
      if (worker.current !== task) return
      if (data.rows) {
        rows.push(...data.rows)
        return
      }
      stop()
      if (data.error) return fail(data.error)
      const events = data.groups.map(({ kind, target, ids }: Omit<Incident, 'rows'> & { ids: number[] }) => ({
        kind,
        target,
        rows: ids.map((id) => rows[id])
      }))
      setFile({ name: input.name, rows, events, view: logView(), key: ++seq.current })
      setStarred(false)
    }
    task.onerror = () => {
      if (worker.current !== task) return
      stop()
      fail('日志解析失败，请重新导入')
    }
    task.postMessage(input)
  }
  function reset() {
    stop()
    setStarred(false)
    setFile(undefined)
    fail('')
  }
  return {
    loading,
    starView,
    open,
    file,
    reset,
    starred,
    setStarred,
    marks,
    favorites,
    toggle,
    error,
    dismiss: () => fail('')
  }
}
