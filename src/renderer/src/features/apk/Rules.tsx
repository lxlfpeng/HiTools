import { useEffect, useState } from 'react'
import {
  Boxes,
  ShieldCheck,
  Fingerprint,
  BookUser,
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  RotateCcw,
  Search,
  Download,
  Upload
} from 'lucide-react'
import { FlatDialog } from '../../components/FlatDialog'
import {
  ruleKinds,
  sourceNames,
  sdkTypes,
  ruleTypes,
  type RuleKind,
  type RuleCenter,
  type RuleCommand,
  type RuleVersion,
  type CustomRule
} from '../../../../shared/apk'
import './rules.scss'

const icons = { sdk: Boxes, pack: ShieldCheck, anti: Fingerprint, custom: BookUser }
const versionName = (kind: RuleKind, v: number) =>
  kind === 'sdk' ? 'v' + v : new Date(v * 1000).toISOString().slice(0, 10)
type Section = RuleKind | 'custom'
type Draft = CustomRule & { index: number }
export function Rules({ close }: { close: (changed: boolean) => void }) {
  const [center, setCenter] = useState<RuleCenter>()
  const [active, select] = useState<Section>('sdk')
  const [search, query] = useState('')
  const [filter, setFilter] = useState('')
  const [limit, setLimit] = useState(80)
  const [draft, edit] = useState<Draft>()
  const [deleting, remove] = useState<number>()
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [changed, setChanged] = useState(false)
  const [available, setAvailable] = useState<RuleVersion>()
  const [confirm, setConfirm] = useState<'rollback' | 'reset'>()
  const source = center?.sets.find((s) => s.kind === active)
  const rows = source?.rows ?? center?.custom.map((r) => ({ ...r, type: sdkTypes[r.type] })) ?? []
  const filtered = rows
    .map((row, index) => ({ ...row, index }))
    .filter(
      (r) =>
        (!filter || r.type === filter) &&
        [r.name, r.label, r.type].join(' ').toLowerCase().includes(search.trim().toLowerCase())
    )
  const clearEdit = () => {
    edit(undefined)
    remove(undefined)
    setConfirm(undefined)
  }
  function switchTo(kind: Section) {
    select(kind)
    query('')
    setFilter('')
    setLimit(80)
    clearEdit()
    setError('')
    setNotice('')
    setAvailable(undefined)
  }
  async function run(cmd: RuleCommand) {
    if (busy) return
    setBusy(cmd.op === 'check' ? '正在检查更新…' : cmd.op === 'update' ? '正在下载并校验…' : '正在读取规则…')
    setNotice('')
    setError('')
    try {
      const res = await window.desktop.manageApkRules(cmd)
      if (res.error) {
        setError(res.error)
        return
      }
      if (res.center) setCenter(res.center)
      if (res.changed) {
        setChanged(true)
        clearEdit()
        setAvailable(undefined)
        query('')
        setFilter('')
      }
      if (cmd.op === 'check') setAvailable(res.available)
      setNotice(res.message || '')
    } catch {
      setError('无法访问规则管理服务')
    } finally {
      setBusy('')
    }
  }
  useEffect(() => {
    void run({ op: 'list' })
  }, [])
  function save() {
    if (!center) return
    const rules = center.custom.slice()
    if (draft) rules[draft.index] = { type: draft.type, name: draft.name.trim(), label: draft.label.trim() }
    else if (deleting !== undefined) rules.splice(deleting, 1)
    else return
    void run({ op: 'save', rules, customId: center.customId })
  }
  const disabled = !!busy || !!draft || deleting !== undefined || !!confirm
  return (
    <FlatDialog
      title="规则管理"
      width={850}
      onCancel={() => {
        if (!busy) close(changed)
      }}
    >
      <div className="rule-center">
        <div className="rule-nav">
          {([...ruleKinds, 'custom'] as const).map((kind) => {
            const Icon = icons[kind]
            const n =
              kind === 'custom' ? center?.custom.length : center?.sets.find((s) => s.kind === kind)?.count
            return (
              <button
                key={kind}
                disabled={disabled}
                aria-pressed={kind === active}
                onClick={() => switchTo(kind)}
              >
                <Icon size={16} />
                {sourceNames[kind]}
                <small>{n?.toLocaleString()}</small>
              </button>
            )
          })}
        </div>
        <div className="rule-panel">
          <div className="rule-top">
            <div>
              <strong>
                {active === 'custom' ? '本地自定义' : active === 'sdk' ? 'LibChecker' : 'ApkCheckPack'}
              </strong>
              {source && (
                <span title={source.revision}>
                  {versionName(source.kind, source.version)} · {source.builtin ? '内置' : '已安装'} ·{' '}
                  {source.revision.slice(0, 7)}
                </span>
              )}
            </div>
            {source ? (
              <button
                className="accent"
                disabled={disabled}
                onClick={() => run({ op: available ? 'update' : 'check', kind: source.kind })}
              >
                <RefreshCw size={14} />
                {available ? '更新至 ' + versionName(source.kind, available.version) : '检查更新'}
              </button>
            ) : (
              active === 'custom' && (
                <button
                  className="accent"
                  disabled={disabled || !center || center.customId === 'invalid'}
                  onClick={() => edit({ type: 0, label: '', name: '', index: center!.custom.length })}
                >
                  <Plus size={15} />
                  新增规则
                </button>
              )
            )}
          </div>
          <div className="rule-actions">
            <button disabled={disabled || !center} onClick={() => run({ op: 'import', kind: active })}>
              <Download size={14} />
              导入
            </button>
            <button disabled={disabled || !center} onClick={() => run({ op: 'export', kind: active })}>
              <Upload size={14} />
              导出
            </button>
            {source && (
              <>
                <button disabled={disabled || !source.previous} onClick={() => setConfirm('rollback')}>
                  <RotateCcw size={14} />
                  回退版本
                </button>
                <button disabled={disabled || source.builtin} onClick={() => setConfirm('reset')}>
                  恢复内置
                </button>
              </>
            )}
          </div>
          {active === 'custom' && (
            <p>按完整库名、组件名或 Action 精确匹配，仅补充官方未识别项。更新不会覆盖自定义规则。</p>
          )}
          {draft && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                save()
              }}
            >
              <select
                aria-label="规则类型"
                value={draft.type}
                onChange={(e) => edit({ ...draft, type: Number(e.target.value) as Draft['type'] })}
              >
                {ruleTypes.map((t) => (
                  <option value={t} key={t}>
                    {sdkTypes[t]}
                  </option>
                ))}
              </select>
              <input
                required
                autoFocus
                maxLength={512}
                aria-label="匹配特征"
                placeholder={draft.type === 0 ? '完整库名，如 libexample.so' : '完整名称'}
                value={draft.name}
                onChange={(e) => edit({ ...draft, name: e.target.value })}
              />
              <input
                required
                maxLength={512}
                aria-label="SDK 名称"
                placeholder="SDK 名称"
                value={draft.label}
                onChange={(e) => edit({ ...draft, label: e.target.value })}
              />
              <button className="accent" disabled={!!busy}>
                保存
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => {
                  clearEdit()
                  setError('')
                }}
              >
                取消
              </button>
            </form>
          )}
          {(deleting !== undefined || confirm) && (
            <div className="rule-confirm">
              <span>
                {deleting !== undefined
                  ? '删除「' + center?.custom[deleting].name + '」？'
                  : confirm === 'reset'
                    ? '恢复此来源的内置版本？'
                    : '回退至 ' + versionName(source!.kind, source!.previous!) + '？'}
              </span>
              <button
                disabled={!!busy}
                onClick={() => (confirm ? run({ op: confirm, kind: source!.kind }) : save())}
              >
                确定
              </button>
              <button disabled={!!busy} onClick={clearEdit}>
                取消
              </button>
            </div>
          )}
          <div className="rule-filter">
            <label>
              <Search size={15} />
              <input
                type="search"
                aria-label="搜索规则"
                placeholder="搜索名称或特征"
                value={search}
                onChange={(e) => {
                  query(e.target.value)
                  setLimit(80)
                }}
              />
            </label>
            <select
              aria-label="筛选规则类型"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value)
                setLimit(80)
              }}
            >
              <option value="">全部类型</option>
              {[...new Set(rows.map((r) => r.type))].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <small>{filtered.length} 条</small>
          </div>
          <div className="rule-list" key={JSON.stringify([search, filter, active])}>
            {filtered.slice(0, limit).map((r) => (
              <div className="rule-item" key={r.index}>
                <div>
                  <strong>{r.label}</strong>
                  <code>{r.name}</code>
                </div>
                <span>{r.type}</span>
                {active === 'custom' && (
                  <>
                    <button
                      title="编辑规则"
                      disabled={disabled}
                      onClick={() => {
                        edit({ ...center!.custom[r.index], index: r.index })
                        setNotice('')
                      }}
                    >
                      <Pencil size={14} />
                    </button>
                    <button title="删除规则" disabled={disabled} onClick={() => remove(r.index)}>
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </div>
            ))}
            {filtered.length > limit && <button onClick={() => setLimit(limit + 80)}>显示更多</button>}
            {!filtered.length && !busy && <p>{!rows.length ? '暂无规则' : '没有匹配的规则'}</p>}
          </div>
        </div>
      </div>
      <div className="rule-status" role="status">
        <span className={error || center?.warnings.length ? 'bad' : ''}>
          {busy ||
            error ||
            center?.warnings.join(' ') ||
            notice ||
            (active === 'pack' ? '左侧按加固方案计数，右侧按匹配特征展示。' : '规则仅在手动检查时联网。')}
        </span>
        {changed && <span>关闭后将应用新规则</span>}
      </div>
    </FlatDialog>
  )
}
