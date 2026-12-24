import { useState, useEffect, useRef } from 'react'
import { bridge } from './common'
import { logRow, ownersOf, resumeTime, type LogRow } from './log'
import type { LogcatEntry } from '../../../../shared/adb'

const maxNum = 9091
const trim = Math.round(maxNum / 10)
const limit = maxNum + trim

export function useLogStream(
  s: { serial: string; active: boolean; revision: number; refresh: () => void },
  paused: boolean
) {
  const [streamError, setStreamError] = useState('')
  const nextId = useRef(0)
  const cursor = useRef<string | undefined>(undefined)
  const tail = useRef<string[]>([])
  const [gap, setGap] = useState(false)
  const [ended, end] = useState(false)
  const [rows, setRows] = useState<LogRow[]>([])

  const flushPending = useRef<() => void>(() => {})
  useEffect(() => {
    if (!s.active || paused) return
    let owner: ReturnType<typeof ownersOf> | undefined
    let firstId = nextId.current
    let endId: number | undefined
    let refreshTimer: number
    let reading = false,
      scheduled = false
    let lastRead = 0
    const unknown = new Set<string>()
    function schedule() {
      if (reading || scheduled || endId !== undefined) return
      scheduled = true
      clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(loadOwners, Math.max(150, 1500 - (Date.now() - lastRead)))
    }
    async function loadOwners() {
      scheduled = false
      reading = true
      const result = await bridge.run(s.serial, 'processes', 'logs').catch(() => undefined)
      reading = false
      lastRead = Date.now()
      if (result) {
        const snapshot = ownersOf(result)
        const from = firstId,
          until = endId ?? nextId.current
        // Restrict late lookups to unresolved records in their own stream and sampling window.
        if (until > from)
          setRows((old) => {
            let next: LogRow[] | undefined
            for (let i = old.length - 1; i >= 0 && old[i].id >= from; i--) {
              const row = old[i]
              if (row.id >= until || (row.packageUser != null && row.tag !== 'ActivityManager')) continue
              const info = snapshot(row)
              if (info.reported && !row.reported) {
                next ??= old.slice()
                next[i] = { ...row, reported: info.reported }
              }
              if (row.packageUser == null && info.pkg && (!row.pkg || info.pkg === row.pkg)) {
                next ??= old.slice()
                next[i] = { ...row, ...info }
              }
            }
            return next ?? old
          })
        firstId = until
        owner = snapshot
      }
      if (endId === undefined) refreshTimer = window.setTimeout(loadOwners, 10000)
    }
    void loadOwners()
    const id = crypto.randomUUID()
    let buffer: LogcatEntry[] = []
    // Resume at the last Android timestamp, including it to avoid skipping ties.
    const since = cursor.current
    const from = since && resumeTime(since)
    const replay = new Map<string, number>()
    for (const raw of tail.current) replay.set(raw, (replay.get(raw) ?? 0) + 1)
    let resuming = !!since
    end(false)
    setStreamError('')
    const flush = () => {
      if (!buffer.length) return
      const batch: LogRow[] = []

      for (const entry of buffer) {
        const info = owner?.(entry)
        if (owner && !info?.pkg) {
          const key = entry.pid + ':' + entry.uid
          if (!unknown.has(key)) {
            if (unknown.size >= 1024) unknown.clear()
            unknown.add(key)
            schedule()
          }
        }
        const row: LogRow = logRow(entry, nextId.current++, info?.pkg)
        row.packageUser = info?.packageUser
        row.reported = info?.reported
        const stamp = entry.seconds + '.' + String(entry.nanos).padStart(9, '0')
        if (resuming && stamp === from && stamp !== since) continue
        const key = (entry.uid ?? '') + ' ' + row.raw
        if (resuming && stamp !== since) {
          // Android may have evicted the checkpoint while the view was paused.
          if (replay.size) setGap(true)
          resuming = false
        }
        if (resuming) {
          const count = replay.get(key) ?? 0
          if (count) {
            if (count === 1) replay.delete(key)
            else replay.set(key, count - 1)
            continue
          }
        }
        if (cursor.current !== stamp) tail.current = []
        cursor.current = stamp
        tail.current.push(key)
        if (tail.current.length > limit) tail.current.shift()
        batch.push(row)
      }
      buffer = []
      if (!batch.length) return
      setRows((old) => {
        const next = old.concat(batch)
        // Trim in batches to avoid rebuilding the entire visible log on every new line.
        if (next.length < limit) return next
        return next.slice(Math.floor((next.length - maxNum) / trim) * trim)
      })
    }
    // Clear must checkpoint records already received, even before the next 200ms flush.
    flushPending.current = flush
    const off = bridge.subscribe((data) => {
      if (data.id !== id) return
      if (data.entries) {
        buffer.push(...data.entries)
        if (buffer.length > limit) {
          buffer = buffer.slice(-limit)
          setGap(true)
        }
      }
      if (data.text.trim()) setStreamError(data.text.trim().slice(0, 240))
      if (data.ended) {
        flush()
        end(true)
      }
    })
    bridge.start(s.serial, 'logcat', id, from)
    const timer = setInterval(flush, 200)
    return () => {
      clearInterval(timer)
      flush()
      endId = nextId.current
      clearTimeout(refreshTimer)
      flushPending.current = () => {}
      off()
      bridge.stop(id)
    }
  }, [s.active, s.serial, s.revision, paused])
  function clear() {
    flushPending.current()
    setGap(false)
    setRows([])
  }

  return {
    rows,
    clear,
    streamError,
    gap,
    ended,
    restart: () => {
      clear()
      cursor.current = undefined
      tail.current = []
      s.refresh()
    }
  }
}
