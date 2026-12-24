import { useEffect, useState } from 'react'
import { useApp } from '../store'

// Only release reproducible views. Documents, background operations and drafts stay live.
export function useDormant(active: boolean, initiallyIdle = false) {
  const [idle, setIdle] = useState(initiallyIdle)
  useEffect(() => {
    if (active) {
      setIdle(false)
      return
    }
    const timer = window.setTimeout(() => setIdle(true), 30_000)
    return () => clearTimeout(timer)
  }, [active])
  return !active && idle
}

export function useToolDormant(id: string) {
  return useDormant(useApp((s) => s.routes[s.cursor] === id))
}
