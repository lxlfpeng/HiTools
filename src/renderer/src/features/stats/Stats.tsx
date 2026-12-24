import { useEffect, useId, useRef, useState } from 'react'
import { ChartNoAxesColumn, CircleQuestionMark, Play, RefreshCw, Pause, X, Search } from 'lucide-react'
import { FlatDialog } from '../../components/FlatDialog'
import { useApp } from '../../store'
import type { AdbResults, Device } from '../../../../shared/adb'
import type { RuleSnapshot } from '../../../../shared/apk'
import { Rules } from '../apk/Rules'
import { cache } from './cache'
import { appLabel, renderStats, scopes, type Scope, type ScanMode } from './model'
import { initial, reason, scan, type Target, type Request } from './scan'
import { AppIcon } from './AppIcon'
import { Results } from './Results'
import { VirtualList } from './VirtualList'
import './stats.scss'

const adb = window.desktop.adb
const defaultScope: Scope = 'user'
const statuses = {
  idle: '等待扫描',
  running: '正在扫描',
  paused: '已暂停',
  interrupted: '扫描中断',
  cancelled: '已取消',
  done: '扫描完成'
}
function Picker({
  list,
  selected,
  close,
  confirm
}: {
  list: AdbResults['scanApps']
  selected: string[]
  close: () => void
  confirm: (ids: string[]) => void
}) {
  const [query, search] = useState('')
  const [ids, set] = useState(() => {
    const previous = new Set(selected)
    return new Set(list.rows.filter((a) => previous.has(a.id)).map((a) => a.id))
  })
  const rows = list.rows.filter((a) =>
    (appLabel(a) + ' ' + a.id).toLowerCase().includes(query.trim().toLowerCase())
  )
  function toggle(keys: string[], add: boolean) {
    const next = new Set(ids)
    for (const id of keys)
      if (add) next.add(id)
      else next.delete(id)
    set(next)
  }
  return (
    <FlatDialog
      title={'选择应用 · Android 用户 ' + list.user}
      width={510}
      onCancel={close}
      okDisabled={!ids.size}
      onOk={() => confirm([...ids])}
    >
      <div className="stat-picker">
        <label className="stat-search">
          <Search size={15} />
          <input
            placeholder="搜索应用名或包名"
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <div className="stat-actions">
          已选 {ids.size} 个
          <button
            className="stat-link"
            onClick={() =>
              toggle(
                rows.map((a) => a.id),
                true
              )
            }
          >
            全选当前结果
          </button>
          <button className="stat-link" onClick={() => set(new Set())}>
            清空
          </button>
        </div>
        <VirtualList
          key={query}
          label="可选应用"
          className="stat-options"
          count={rows.length}
          rowHeight={38}
          empty={<p>没有匹配结果</p>}
        >
          {(index) => {
            const a = rows[index]
            return (
              <label key={a.id} title={[a.label, a.id].filter(Boolean).join(' ')}>
                <input
                  type="checkbox"
                  checked={ids.has(a.id)}
                  onChange={(e) => toggle([a.id], e.target.checked)}
                />
                <AppIcon app={a} size={24} />
                <span>
                  {a.label} {a.id}
                </span>
                <small>{a.system ? '系统' : '用户'}</small>
              </label>
            )
          }}
        </VirtualList>
      </div>
    </FlatDialog>
  )
}

export default function Stats() {
  const [devices, setDevices] = useState<Device[]>([])
  const [serial, select] = useState('')
  const [mode, setMode] = useState<ScanMode>('quick')
  const [scope, setScope] = useState<Scope>(defaultScope)
  const helpId = useId()
  const hintId = useId()
  const [manual, setManual] = useState<{ device: string; ids: string[] }>()
  const [picker, showPicker] = useState<AdbResults['scanApps']>()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<keyof typeof statuses>('idle')
  const [progress, update] = useState(initial)
  const [error, fail] = useState('')
  const [confirm, ask] = useState(false)
  const [source, setSource] = useState<Target>()
  const [editing, edit] = useState('')
  const [notice, notify] = useState('')
  const [refreshing, showRefresh] = useState('')
  const snapshot = useRef<RuleSnapshot | undefined>(undefined)
  const [context, describe] = useState<object>()
  const controller = useRef<AbortController | null>(null)
  const last = useRef<Request | undefined>(undefined)
  const running = status === 'running'
  const resumable = status === 'paused' || status === 'interrupted'
  const locked = running || busy
  const online = devices.some((d) => d.serial === serial)
  const { rows, total, current, stage, warning, reused, matched } = progress
  const reset = () => {
    update(initial)
    setStatus('idle')
    describe(undefined)
    snapshot.current = undefined
    notify('')
    last.current = undefined
    fail('')
  }
  // Drop the target after the result view unmounts. This also retires React's
  // previous render with its callbacks referencing the entire inventory.
  useEffect(() => {
    if (status === 'idle') setSource(undefined)
  }, [status])
  function clearSelection() {
    setManual(undefined)
    if (scope === 'manual') setScope(defaultScope)
  }
  async function refresh() {
    setBusy(true)
    fail('')
    try {
      const list = (await adb.run('', 'devices')).devices.filter((d) => d.state === 'device')
      setDevices(list)
      select((s) => s || list[0]?.serial || '')
    } catch (e) {
      fail(reason(e))
      setDevices([])
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void refresh()
    return () => controller.current?.abort()
  }, [])
  async function choose() {
    setBusy(true)
    fail('')
    try {
      showPicker(await adb.run(serial, 'scanApps'))
    } catch (e) {
      fail(reason(e))
    } finally {
      setBusy(false)
    }
  }
  async function start() {
    if (locked || controller.current) return
    const job = new AbortController()
    controller.current = job
    const request =
      resumable && last.current
        ? last.current
        : {
            serial,
            mode,
            scope,
            selected: scope === 'manual' ? (manual?.ids ?? []) : [],
            expected: scope === 'manual' ? manual?.device : undefined
          }
    last.current = request
    notify('')
    setStatus('running')
    fail('')
    update((old) => ({ ...old, stage: '正在读取应用列表…', current: '' }))
    try {
      await scan(
        request,
        job.signal,
        (t, rules) => {
          last.current = { ...request, expected: t.deviceKey }
          snapshot.current = rules
          setSource(t)
          describe({
            user: t.user,
            scope: scopes[request.scope],
            mode: request.mode,
            started: new Date().toISOString(),
            versions: rules.versions,
            customCount: rules.custom.length
          })
          update(initial)
        },
        update
      )
      if (!job.signal.aborted) setStatus('done')
    } catch (e) {
      if (!job.signal.aborted) {
        setStatus('interrupted')
        fail(reason(e))
      }
    } finally {
      if (controller.current === job) controller.current = null
    }
  }
  function stop(pause: boolean) {
    controller.current?.abort()
    controller.current = null
    setStatus(pause ? 'paused' : 'cancelled')
    fail('')
  }
  async function reanalyze(pkg: string) {
    const rules = snapshot.current
    const previous = rows.find((a) => a.id === pkg)
    if (!source || !previous || !rules || locked || controller.current) return
    const job = new AbortController()
    controller.current = job
    setBusy(true)
    showRefresh(appLabel(previous))
    fail('')
    notify('')
    let next = initial
    let target = source
    try {
      await scan(
        { mode, serial, expected: source.deviceKey, pkg, rules },
        job.signal,
        (t) => {
          target = t
        },
        (p) => {
          next = p
        }
      )
      job.signal.throwIfAborted()
      const row = next.rows[0]
      if (!row?.data) throw Error(row?.error || '未能读取应用')
      setSource(target)
      const warning = next.warning
      update((old) => ({
        ...old,
        rows: old.rows.map((a) => (a.id === pkg ? row : a)),
        reused: old.reused - Number(previous.cacheUse === 'hit'),
        matched: old.matched - Number(previous.cacheUse === 'match'),
        warning: [...new Set([old.warning, warning].filter(Boolean))].join(' · ')
      }))
      notify('已重新分析 ' + appLabel(row))
    } catch (e) {
      if (!job.signal.aborted) fail('重新分析失败，已保留原结果。' + reason(e))
    } finally {
      if (controller.current === job) controller.current = null
      showRefresh('')
      setBusy(false)
    }
  }
  async function clear() {
    ask(false)
    setBusy(true)
    try {
      await cache.clear()
      reset()
      clearSelection()
    } catch (e) {
      fail(reason(e))
    } finally {
      setBusy(false)
    }
  }
  async function save(format: 'csv' | 'json') {
    setBusy(true)
    fail('')
    try {
      await window.desktop.saveText(
        renderStats(format, rows, { ...context, status: statuses[status], total, warning }),
        'app-stats.' + format
      )
    } catch (e) {
      fail(reason(e))
    } finally {
      setBusy(false)
    }
  }
  function open(pkg: string) {
    if (!source) return
    const { serial, user, sessionId } = source
    useApp.setState({ pendingApk: { serial, user, sessionId, pkg, origin: 'stats' } })
    useApp.getState().go('apk')
  }
  return (
    <div className="app-stats">
      <div className="stat-actions">
        <select
          aria-label="统计设备"
          value={serial}
          disabled={locked}
          onChange={(e) => {
            select(e.target.value)
            reset()
            clearSelection()
          }}
        >
          {!online && <option value={serial}>{serial ? serial + ' · 未连接' : '未连接设备'}</option>}
          {devices.map((d) => (
            <option key={d.serial} value={d.serial}>
              {d.model} · {d.serial}
            </option>
          ))}
        </select>
        <button
          className="stat-btn"
          aria-label="刷新设备"
          title="刷新设备"
          disabled={locked}
          onClick={refresh}
        >
          <RefreshCw size={15} />
        </button>
        <div className="stat-mode">
          <select
            aria-label="扫描模式"
            aria-describedby={status === 'idle' ? hintId : undefined}
            disabled={locked}
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as ScanMode)
              reset()
            }}
          >
            <option value="quick">快速扫描</option>
            <option value="full">完整扫描</option>
          </select>
          <button
            className="stat-mode-help"
            aria-label="扫描模式说明"
            title="对比快速扫描和完整扫描"
            popoverTarget={helpId}
          >
            <CircleQuestionMark size={16} />
          </button>
          <section id={helpId} popover="auto" className="stat-mode-info" aria-label="扫描模式对比">
            <strong>快速扫描</strong>
            <p>
              仅读取应用清单和原生库路径，不传输整个 APK。可统计 SDK
              和权限，并按原生库路径识别加固。依赖其他文件或 DEX 的特征可能漏检。
            </p>
            <strong>完整扫描</strong>
            <p>
              适合深入分析。将主包和分包传到电脑，额外检查 DEX 字符串和包内文件，可识别更多 SDK
              并检测加固和安全特征，耗时更长。
            </p>
          </section>
        </div>
        <select
          aria-label="扫描范围"
          value={scope}
          disabled={locked}
          onChange={(e) => {
            const next = e.target.value as Scope
            if (next === 'manual') {
              void choose()
              return
            }
            setScope(next)
            reset()
          }}
        >
          {Object.entries(scopes).map(([k, v]) => (
            <option key={k} value={k} disabled={k === 'manual' && !online}>
              {v}
            </option>
          ))}
        </select>
        {scope === 'manual' && (
          <button className="stat-btn" disabled={!online || locked} onClick={choose}>
            选择应用 ({manual?.ids.length ?? 0})
          </button>
        )}
        {running ? (
          <button className="stat-btn" onClick={() => stop(true)}>
            <Pause size={14} />
            暂停
          </button>
        ) : (
          <button
            className="stat-btn primary"
            disabled={!online || busy || (scope === 'manual' && !manual?.ids.length)}
            onClick={start}
          >
            <Play size={14} />
            {resumable ? '继续扫描' : rows.length ? '增量扫描' : '开始扫描'}
          </button>
        )}
        {(running || resumable) && (
          <button className="stat-btn" disabled={busy} onClick={() => stop(false)}>
            <X size={14} />
            取消
          </button>
        )}
        <div className="stat-end">
          {!!rows.length && !running && (
            <>
              <button
                className="stat-link"
                disabled={busy}
                onClick={reset}
                title="释放本次统计结果，保留增量扫描缓存"
              >
                清空结果
              </button>
              <button className="stat-btn" disabled={busy} onClick={() => save('csv')}>
                导出 CSV
              </button>
              <button className="stat-btn" disabled={busy} onClick={() => save('json')}>
                导出 JSON
              </button>
            </>
          )}
          <button className="stat-link" disabled={locked} onClick={() => ask(true)}>
            清除缓存
          </button>
        </div>
      </div>
      {status === 'idle' && (
        <p className="stat-mode-hint" id={hintId} role="status">
          {mode === 'quick'
            ? '快速扫描统计 SDK 和权限，按原生库路径识别加固，无需传输整个 APK。完整扫描还会检查包内文件、DEX 和安全特征。'
            : '完整扫描会传输主包和分包，检查 DEX 和包内文件，检测加固和安全特征。应用越多，耗时越长。'}
        </p>
      )}
      {editing && (
        <Rules
          nativeName={editing}
          close={(changed) => {
            edit('')
            if (changed) notify('规则已更新，下次增量扫描将应用新规则。')
          }}
        />
      )}
      {refreshing && (
        <div className="stat-actions" role="status">
          正在重新分析 {refreshing}
          <button className="stat-link" onClick={() => controller.current?.abort()}>
            取消重新分析
          </button>
        </div>
      )}
      {notice && <small role="status">{notice}</small>}
      {error && (
        <div className="danger" role="alert">
          {error} {resumable && !error.includes('完整扫描') && '请检查连接，刷新设备后继续。'}
        </div>
      )}
      {warning && <div className="stat-warning">{warning}</div>}
      {status !== 'idle' && (
        <div className="stat-progress">
          <div>
            <b>{statuses[status]}</b>
            {source && <span>用户 {source.user}</span>}
            <span>
              {rows.length} / {total}
            </span>
            <span>缓存 {reused}</span>
            <span>重匹配 {matched}</span>
            {running && (
              <small>
                {current}　{stage}
              </small>
            )}
          </div>
          <progress max={total || 1} value={rows.length} />
        </div>
      )}
      {!!rows.length && snapshot.current ? (
        <Results
          addRule={edit}
          reanalyze={!locked && online && source ? reanalyze : undefined}
          catalog={snapshot.current.catalog}
          mode={mode}
          rows={rows}
          open={!locked && online && source ? open : undefined}
        />
      ) : (
        <section className="stat-empty">
          <ChartNoAxesColumn size={44} />
          <h2>
            {running
              ? '正在准备统计结果'
              : status === 'done'
                ? '此范围内没有应用'
                : '查看哪些应用使用了同一个 SDK'}
          </h2>
          {!online && <p>请连接已授权 USB 调试的 Android 设备，然后刷新设备列表。</p>}
          <p>本机保存识别特征和结果，不保留 APK 文件。</p>
          {!online && (
            <button className="stat-link" onClick={() => useApp.getState().go('adb')}>
              前往设备管理
            </button>
          )}
        </section>
      )}
      {picker && (
        <Picker
          list={picker}
          selected={picker.deviceKey === manual?.device ? manual.ids : []}
          close={() => showPicker(undefined)}
          confirm={(ids) => {
            showPicker(undefined)
            if (scope === 'manual' && manual?.device === picker.deviceKey) {
              const previous = new Set(manual.ids)
              if (previous.size === ids.length && ids.every((id) => previous.has(id))) return
            }
            setManual({ ids, device: picker.deviceKey })
            setScope('manual')
            reset()
          }}
        />
      )}
      {confirm && (
        <FlatDialog title="清除应用统计缓存" onCancel={() => ask(false)} onOk={clear}>
          <p>将移除所有设备的本机统计结果和匹配特征，下次扫描需要重新读取安装包。</p>
        </FlatDialog>
      )}
    </div>
  )
}
