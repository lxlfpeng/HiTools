import systemTheme from 'licia/theme'
import { useApp } from '../../store'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import type { AdbAction, AdbResults, ProcessRow } from '../../../../shared/adb'
import { RefreshCw } from 'lucide-react'
import { FlatDialog } from '../../components/FlatDialog'

export type ProcessLink = {
  page: '应用' | '日志' | '文件' | '性能'
  user: string
  path?: string
  system?: boolean
} & ({ row: ProcessRow; pkg?: never } | { row?: never; pkg: string })
export const Target = createContext<{
  serial: string
  active: boolean
  sessionId?: number
  link?: ProcessLink
  navigate?: (target: ProcessLink) => void
}>({
  serial: '',
  active: false
})
export const bridge = window.desktop.adb
export const reason = (err: unknown) =>
  String(err).replace(/^.*?invoking remote method .*?: (?:Error: )?|^Error: /, '')
export function bytes(n?: number) {
  if (n === undefined) return '—'
  const i = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]
}
export function useDevice() {
  const { serial, active, sessionId } = useContext(Target)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const feedback = useRef(0)
  function clearFeedback() {
    feedback.current++
    setMessage('')
    setError('')
  }
  async function run<K extends AdbAction>(action: K, arg?: string, value?: string, reload = false) {
    return perform(() => bridge.run(serial, action, arg, value), reload, action !== 'appInfo')
  }
  async function perform<T>(task: () => Promise<T>, reload = false, notify = true) {
    if (!active || busy) return
    setBusy(true)
    clearFeedback()
    const token = feedback.current
    try {
      const data = await task()
      if (reload) refresh((n) => n + 1)
      if (token === feedback.current && typeof data === 'string' && notify) setMessage(data)
      return data
    } catch (e) {
      if (token === feedback.current) setError(reason(e))
    } finally {
      setBusy(false)
    }
  }
  return {
    serial,
    sessionId,
    active,
    busy,
    run,
    perform,
    error,
    message,
    revision,
    clearFeedback,
    refresh: () => {
      clearFeedback()
      refresh((n) => n + 1)
    }
  }
}
export function useRead<K extends AdbAction>(action: K, arg = '', interval = 0, paused = false) {
  const state = useDevice()
  const { serial, active, revision } = state
  const [result, setData] = useState<{ arg: string; data: AdbResults[K] }>()
  const data = result?.arg === arg ? result.data : undefined
  const [reading, setReading] = useState(false)
  const [failure, setFailure] = useState('')
  useEffect(() => {
    if (!active || paused) {
      setReading(false)
      return
    }
    let closed = false,
      timer: number
    const load = async () => {
      setReading(true)
      try {
        const result = await bridge.run(serial, action, arg)
        if (!closed) {
          setData({ arg, data: result })
          setFailure('')
        }
      } catch (e) {
        if (!closed) {
          setData(undefined)
          setFailure(reason(e))
        }
      } finally {
        if (!closed) {
          setReading(false)
          if (interval) timer = window.setTimeout(load, interval)
        }
      }
    }
    void load()
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [serial, active, action, arg, revision, interval, paused])
  // A late write must not overwrite a more recent scan or a different target.
  function updateData(change: (data: AdbResults[K]) => AdbResults[K]) {
    setData((old) => (old && old === result ? { ...old, data: change(old.data) } : old))
  }
  return { ...state, data, reading, updateData, error: state.error || failure }
}
export function Status({
  state,
  children,
  busyText = '正在执行…'
}: {
  busyText?: string
  state: ReturnType<typeof useDevice> & { reading?: boolean }
  children?: ReactNode
}) {
  return (
    <div className="adb-status" role="status">
      <span className={state.error ? 'error' : ''} title={state.error}>
        {state.error || (state.busy ? busyText : state.message || children)}
      </span>
      {state.reading && <span>正在读取…</span>}
    </div>
  )
}
export function Refresh({ state }: { state: ReturnType<typeof useDevice> & { reading?: boolean } }) {
  return (
    <button title="刷新" disabled={state.busy || state.reading} onClick={state.refresh}>
      <RefreshCw size={15} />
      刷新
    </button>
  )
}
export function FieldDialog({
  title,
  initial = '',
  submit,
  close,
  description
}: {
  title: string
  initial?: string
  submit: (value: string) => void
  close: () => void
  description?: string
}) {
  const [input, setInput] = useState(initial)
  function ok() {
    if (input.trim()) {
      close()
      submit(input)
    }
  }
  return (
    <FlatDialog title={title} onCancel={close} onOk={ok}>
      {description && <p className="adb-tip">{description}</p>}
      <input
        className="rename-field"
        aria-label={title}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) ok()
        }}
      />
    </FlatDialog>
  )
}
export function Filter({
  value,
  set,
  placeholder = '过滤'
}: {
  value: string
  set: (value: string) => void
  placeholder?: string
}) {
  return (
    <input
      className="adb-filter"
      type="search"
      aria-label={placeholder}
      placeholder={placeholder}
      value={value}
      onChange={(e) => set(e.target.value)}
    />
  )
}
export const matches = (input: string, q: string) => input.toLowerCase().includes(q.trim().toLowerCase())

function watchTheme(change: () => void) {
  systemTheme.on('change', change)
  return () => {
    systemTheme.off('change', change)
  }
}

export function useAdbTheme() {
  const preference = useApp((state) => state.prefs.theme)
  const system = useSyncExternalStore(watchTheme, systemTheme.get)
  return preference === 'system' ? system : preference
}
