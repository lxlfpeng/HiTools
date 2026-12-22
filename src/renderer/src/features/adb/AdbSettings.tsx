import { useEffect, useRef, useState } from 'react'
import type { AdbProgram, AdbSource, Device } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { bridge, reason } from './common'

const modes = [
  ['auto', '自动查找本机 ADB', '自动查找会检查 Android SDK 目录和 PATH，未找到可用程序时使用内置 ADB。'],
  ['bundled', '使用内置 ADB', '使用 HiTools 随附的 ADB，忽略本机 SDK 和 PATH。'],
  ['custom', '自定义路径', '点击「浏览…」选择可信的 adb 或 adb.exe。路径失效时需要重新选择。']
] as const
const labels = { local: '本机 ADB', bundled: '内置 ADB', custom: '自定义 ADB' }
function connection(count: number, online: number) {
  return `连接正常，发现 ${count} 台设备` + (online < count ? `，其中 ${online} 台在线` : '')
}

export function AdbSettings({
  path,
  devices,
  failure,
  onClose,
  onSaved
}: {
  path: string
  devices: Device[]
  failure: string
  onClose: () => void
  onSaved: (changed: boolean) => void
}) {
  const [draft, setDraft] = useState<AdbSource>()
  const [program, setProgram] = useState<AdbProgram>()
  const [testResult, setTestResult] = useState<{ scan: Device[]; status?: string; error?: string }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const request = useRef(0)
  useEffect(() => {
    let active = true
    bridge
      .run('', 'adbSource')
      .then((source) => {
        if (active) setDraft(source)
      })
      .catch((e) => {
        if (active) setError(reason(e))
      })
    return () => {
      active = false
    }
  }, [])

  async function check(source: AdbSource, test = false) {
    const id = ++request.current
    setError('')
    setTestResult(undefined)
    if (!test) setProgram(undefined)
    if (source.mode === 'custom' && !source.custom) {
      setBusy('')
      return
    }
    setBusy(test ? '正在测试连接…' : '正在检测…')
    try {
      const found = await bridge.run('', test ? 'testAdb' : 'detectAdb', source.mode, source.custom)
      if (id !== request.current) return
      setProgram(found)
      if ('count' in found) setTestResult({ scan: devices, status: connection(found.count, found.online) })
    } catch (e) {
      if (id !== request.current) return
      if (test) setTestResult({ scan: devices, error: reason(e) })
      else setError(reason(e))
    } finally {
      if (id === request.current) setBusy('')
    }
  }

  useEffect(() => {
    if (draft) void check(draft)
  }, [draft, path])

  async function browse() {
    if (!draft) return
    try {
      const custom = await bridge.run('', 'browseAdb')
      if (custom) setDraft({ ...draft, custom })
    } catch (e) {
      setError(reason(e))
    }
  }

  const saving = busy === '正在保存…'
  async function save() {
    if (!draft) return
    setBusy('正在保存…')
    setError('')
    try {
      const result = await bridge.run('', 'saveAdb', draft.mode, draft.custom)
      onSaved(result.changed)
    } catch (e) {
      setError(reason(e))
      setBusy('')
    }
  }
  const selected = draft?.mode === 'custom'
  const current = program && path === program.path
  // The main panel publishes a new array on every successful or failed scan.
  // Keep candidate results, but let newer live scans supersede an active test.
  const result = current && testResult?.scan !== devices ? undefined : testResult
  const problem = error || result?.error
  const hint = current
    ? failure || connection(devices.length, devices.filter((d) => d.state === 'device').length)
    : selected && !draft.custom
      ? '请选择 ADB 程序'
      : '点击「测试连接」检查设备列表'
  return (
    <FlatDialog
      title="ADB 设置"
      width={650}
      onCancel={() => {
        if (!saving) onClose()
      }}
    >
      <div className="adb-source">
        <strong>ADB 来源</strong>
        {modes.map(([mode, title]) => (
          <label key={mode}>
            <input
              type="radio"
              name="adb-source"
              disabled={!draft || saving}
              checked={draft?.mode === mode}
              onChange={() => draft && setDraft({ ...draft, mode })}
            />
            {title}
          </label>
        ))}
        <div className="source-path">
          <input
            aria-label="自定义 ADB 路径"
            readOnly
            disabled={!selected}
            value={draft?.custom ?? ''}
            title={draft?.custom}
          />
          <button disabled={!selected || saving} onClick={browse}>
            浏览…
          </button>
        </div>
        <div className="source-hint">{modes.find(([mode]) => mode === draft?.mode)?.[2]}</div>
        <div className="source-details" aria-live="polite">
          <strong>{program ? labels[program.source] + ' · ' + program.version : 'ADB 检测结果'}</strong>
          <input
            readOnly
            aria-label="实际执行路径"
            value={program?.path ?? ''}
            title={program?.path}
            onFocus={(e) => e.currentTarget.select()}
          />
          {problem ? (
            <span className="error" role="alert">
              {problem}
            </span>
          ) : (
            <span>{busy || result?.status || hint}</span>
          )}
        </div>
        <div className="source-actions">
          <button disabled={!!busy || !draft} onClick={() => draft && check(draft)}>
            重新检测
          </button>
          <button disabled={!!busy || !program} onClick={() => draft && check(draft, true)}>
            测试连接
          </button>
          <button className="source-save" disabled={!!busy || !program} onClick={save}>
            保存设置
          </button>
        </div>
      </div>
    </FlatDialog>
  )
}
