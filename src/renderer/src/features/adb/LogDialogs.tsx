import { useEffect, useMemo, useState } from 'react'
import { Copy, Trash2 } from 'lucide-react'
import { FlatDialog } from '../../components/FlatDialog'
import { bridge } from './common'
import { formatPreview } from './formatPreview'
import { defaults, packageName, type LogFilter, type LogRow } from './log'

type Settings = { filter: LogFilter; apply: (f: LogFilter) => void; close: () => void }
export function LogSettings({ filter, apply, close }: Settings) {
  const [draft, set] = useState(filter)
  const fields = [
    ['colors', '高亮关键词', 'token, success, error'],
    ['omitTag', '排除标签', 'Choreographer, OpenGLRenderer'],
    ['omitPkg', '排除包名', 'com.android.systemui'],
    ['omitText', '排除正文', 'heartbeat, ping'],
    ['omitPid', '排除 PID', '123, 456']
  ] as const
  return (
    <FlatDialog title="高亮与排除" width={490} onCancel={close} onOk={() => apply(draft)}>
      <div className="perf-dialog log-settings">
        {fields.map(([id, label, hint]) => (
          <label key={id}>
            <span>{label}</span>
            <input
              className="rename-field"
              value={draft[id]}
              placeholder={hint}
              onChange={(e) => set({ ...draft, [id]: e.target.value })}
            />
          </label>
        ))}
        {(['skipPkg', 'skipTag'] as const).map(
          (key) =>
            draft[key] && (
              <label key={key}>
                <span>{key === 'skipPkg' ? '精确排除包名' : '精确排除标签'}</span>
                <select
                  className="rename-field"
                  value=""
                  onChange={(e) =>
                    set({
                      ...draft,
                      [key]: draft[key]
                        .split('\n')
                        .filter((v) => v !== e.target.value)
                        .join('\n')
                    })
                  }
                >
                  <option disabled value="">
                    选择要移除的项（{draft[key].split('\n').length}）
                  </option>
                  {draft[key].split('\n').map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
            )
        )}
        <small>
          多项用逗号分隔。高亮不会隐藏其他日志。过滤框也支持 -tag:标签、-package:包名、-message:"关键词" 和
          -pid:进程号。
        </small>
        <button
          onClick={() =>
            set({
              ...draft,
              skipTag: '',
              skipPkg: '',
              colors: '',
              omitTag: '',
              omitText: '',
              omitPkg: '',
              omitPid: ''
            })
          }
        >
          清空高亮与排除
        </button>
      </div>
    </FlatDialog>
  )
}
type Preset = { name: string; filter: LogFilter }
const key = 'adb.log.presets'
function readSaved(): Preset[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]')
    if (Array.isArray(data))
      return data
        .map((p) => ({ ...p, filter: { ...defaults, ...p?.filter } }))
        .filter(
          (p) =>
            typeof p?.name === 'string' &&
            Object.entries(defaults).every(([k, v]) => typeof p.filter?.[k] === typeof v)
        )
  } catch {
    /* ignore invalid local preferences */
  }
  return []
}
export function Presets({ filter, apply, close }: Settings) {
  const [saved, update] = useState(readSaved)
  const [name, set] = useState('')
  const [error, fail] = useState('')
  function store(list: Preset[]) {
    try {
      localStorage.setItem(key, JSON.stringify(list))
      update(list)
      return true
    } catch {
      fail('无法保存，请检查本地存储空间')
      return false
    }
  }
  function save() {
    if (!name.trim()) return
    if (store([{ name: name.trim(), filter }, ...saved.filter((p) => p.name !== name.trim())])) close()
  }
  return (
    <FlatDialog title="常用过滤" width={455} onCancel={close}>
      <div className="perf-dialog">
        <div className="log-actions">
          <input
            className="rename-field"
            placeholder="过滤条件名称"
            value={name}
            maxLength={60}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) save()
            }}
          />
          <button disabled={!name.trim()} onClick={save}>
            {saved.some((p) => p.name === name.trim()) ? '覆盖同名条件' : '保存当前条件'}
          </button>
        </div>
        <small>{error || '保存在本机，包含当前应用、级别、搜索词、高亮和排除设置。'}</small>
        <div className="perf-list">
          {saved.map((p) => (
            <div key={p.name} className="perf-entry">
              <button className="log-preset" onClick={() => apply(p.filter)}>
                {p.name}
              </button>
              <button title={'删除 ' + p.name} onClick={() => store(saved.filter((i) => i !== p))}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </FlatDialog>
  )
}
function pretty(raw: string) {
  const text = raw.trim()
  const kind = text.startsWith('<') ? 'XML' : /^[\[{]/.test(text) ? 'JSON' : undefined
  if (kind && text.length <= 200000) {
    try {
      return { kind, text: formatPreview(text, kind) }
    } catch {
      /* preserve malformed and mixed log text */
    }
  }
}
export function LogDetail({
  rows,
  serial,
  label,
  close,
  copy
}: {
  rows: LogRow[]
  serial: string
  label?: string
  close: () => void
  copy: (s: string) => void
}) {
  const r = rows[0]
  const [app, set] = useState(label)
  useEffect(() => {
    if (!serial || label || !r.packageUser || !r.pkg) return
    let alive = true
    void bridge
      .run(serial, 'app', r.pkg, r.packageUser)
      .then((info) => {
        if (alive) set(info?.label)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [r, label, serial])
  const [original, raw] = useState(false)
  const [q, search] = useState('')
  const message = rows.map((r) => r.message).join('\n')
  const formatted = useMemo(() => pretty(message), [message])
  const body = !original && formatted ? formatted.text : message
  const pieces = useMemo(
    () => (q ? body.split(new RegExp('(' + q.replace(/[.*+?^$()|[\]\\]/g, '\\$&') + ')', 'ig')) : [body]),
    [q, body]
  )
  return (
    <FlatDialog title="日志详情" width={730} onCancel={close}>
      <div className="perf-dialog log-detail">
        <div>
          <b>{app || packageName(r)}</b> {app && r.pkg} {r.packageUser != null && ' · 用户 ' + r.packageUser}
          <small>
            {r.stamp} · PID {r.pid} · TID {r.tid} · {r.level} · {r.tag}
          </small>
        </div>
        <div className="log-actions">
          {formatted && (
            <>
              <button aria-pressed={!original} onClick={() => raw(false)}>
                {formatted.kind}
              </button>
              <button aria-pressed={original} onClick={() => raw(true)}>
                原文
              </button>
            </>
          )}
          <input
            className="rename-field"
            type="search"
            placeholder="搜索详情"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          {q && <small>{(pieces.length - 1) / 2} 处</small>}
          <button onClick={() => copy(message)}>
            <Copy size={13} />
            复制正文
          </button>
          <button onClick={() => copy(rows.map((r) => r.raw).join('\n'))}>复制完整日志</button>
        </div>
        <pre>{pieces.map((s, i) => (i % 2 ? <mark key={i}>{s}</mark> : s))}</pre>
      </div>
    </FlatDialog>
  )
}

export function LogTime({ filter, apply, close }: Settings) {
  const [since, start] = useState(filter.since)
  const [until, end] = useState(filter.until)
  const invalid = !!(since && until && Date.parse(since) > Date.parse(until))
  return (
    <FlatDialog
      title="日志时间范围"
      width={440}
      onCancel={close}
      okDisabled={invalid}
      onOk={() => apply({ ...filter, since, until })}
    >
      <div className="perf-dialog log-settings">
        <label>
          <span>开始时间</span>
          <input
            type="datetime-local"
            step="0.001"
            className="rename-field"
            value={since}
            onChange={(e) => start(e.target.value)}
          />
        </label>
        <label>
          <span>结束时间</span>
          <input
            type="datetime-local"
            step="0.001"
            className="rename-field"
            value={until}
            onChange={(e) => end(e.target.value)}
          />
        </label>
        <small>
          {invalid ? '开始时间不能晚于结束时间' : '按本机时间筛选已有日志，包含起止时刻。留空表示不限。'}
        </small>
        <button
          onClick={() => {
            start('')
            end('')
          }}
        >
          清空时间范围
        </button>
      </div>
    </FlatDialog>
  )
}
