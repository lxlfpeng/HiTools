import { useEffect, useRef, useState } from 'react'

// Each operation owns a worker. Terminate synchronous parsers on cancellation or input changes.
export function useWorkerJob() {
  const current = useRef<Worker | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => () => current.current?.terminate(), [])
  function cancel() {
    current.current?.terminate()
    current.current = null
    setBusy(false)
  }
  function run<T>(worker: Worker, input: unknown, done: (response: T) => void, fail: () => void) {
    cancel()
    current.current = worker
    setBusy(true)
    worker.onmessage = ({ data }) => {
      if (current.current !== worker) return
      cancel()
      done(data)
    }
    worker.onerror = worker.onmessageerror = () => {
      if (current.current !== worker) return
      cancel()
      fail()
    }
    worker.postMessage(input)
  }
  return { busy, run, cancel }
}
