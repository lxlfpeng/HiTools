import { useEffect, useState } from 'react'
import { File, Type, RefreshCw, Trash2 } from 'lucide-react'
import {
  historyPageSize,
  previewLimit,
  type HashFilter,
  type HashRecord,
  type HistoryAction,
  type HistoryPage
} from '../../../../shared/hash'
import { FlatDialog, alertUser } from '../../components/FlatDialog'
import { useApp } from '../../store'
import { HashResults } from './HashResults'
import './history.scss'

const filters = { all: '全部', text: '文本', file: '文件' }
const statuses = { available: '文件存在', missing: '已删除', changed: '已变更', unavailable: '无法访问' }
const date = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
})
function summary(row: HashRecord) {
  if (row.kind === 'file') return row.name
  if (!row.bytes) return '空文本'
  return (row.preview.trim() || '空白字符') + (row.truncated ? '…' : '')
}
function FileStatus({ row }: { row: HashRecord }) {
  if (!row.status) return null
  return (
    <span
      className={'file-state ' + row.status}
      title={
        row.status === 'missing'
          ? '原路径不存在，文件可能已删除或移动'
          : row.status === 'changed'
            ? '文件大小或修改时间已改变'
            : '按原路径检查文件状态'
      }
    >
      {statuses[row.status]}
    </span>
  )
}

export function HashHistory({ revision }: { revision: number }) {
  const active = useApp((s) => s.routes[s.cursor] === 'hash')
  const [filter, setFilter] = useState<HashFilter>('all')
  const [page, setPage] = useState(0)
  const [data, setData] = useState<HistoryPage>()
  const [selected, select] = useState<number>()
  const [expected, verify] = useState('')
  const [refresh, reload] = useState(0)
  const [confirm, setConfirm] = useState<HistoryAction>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const rows = data?.rows ?? []
  const current = rows.find((r) => r.id === selected) ?? rows[0]
  const pages = data ? Math.ceil(data.total / historyPageSize) : 0
  const scope = filters[filter]
  const clearLabel = filter === 'all' ? '清空记录' : '清空' + scope + '记录'

  useEffect(() => {
    if (!active || saving || confirm) return
    let disposed = false
    let loading = false
    async function load() {
      if (loading || document.hidden) return
      loading = true
      try {
        const result = await window.desktop.hashHistory(filter, page)
        if (disposed) return
        setData(result)
        setPage(result.page)
        setError('')
      } catch {
        if (!disposed) setError('历史记录读取失败，请刷新重试')
      } finally {
        loading = false
      }
    }
    void load()
    const timer = filter === 'text' ? undefined : window.setInterval(load, 4000)
    window.addEventListener('focus', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      disposed = true
      window.clearInterval(timer)
      window.removeEventListener('focus', load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [active, filter, page, refresh, revision, saving, confirm])
  function show(next: HashFilter, index: number) {
    if (filter === next && page === index) return
    setData(undefined)
    select(undefined)
    setFilter(next)
    setPage(index)
    verify('')
  }
  async function remove() {
    if (!confirm || saving) return
    setSaving(true)
    try {
      await window.desktop.removeHashHistory(confirm)
      setData(undefined)
      select(undefined)
      verify('')
      if (confirm.action === 'clear') setPage(0)
      setConfirm(undefined)
    } catch {
      setConfirm(undefined)
      alertUser('删除记录失败', '请检查本机存储权限和可用空间后重试。')
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <div className="flat-toolbar history-tools">
        {(Object.keys(filters) as HashFilter[]).map((key) => (
          <button key={key} aria-pressed={key === filter} onClick={() => show(key, 0)}>
            {filters[key]}
          </button>
        ))}
        <span className="muted space">{data && '共 ' + data.total + ' 条'}</span>
        <button onClick={() => reload((n) => n + 1)} title="重新检查文件状态">
          <RefreshCw size={14} />
          刷新
        </button>
        <button disabled={!data?.total || saving} onClick={() => setConfirm({ action: 'clear', filter })}>
          {clearLabel}
        </button>
      </div>
      {error && (
        <div role="alert" className="error history-error">
          {error}
        </div>
      )}
      {!current ? (
        <div className="history-empty muted">
          {data ? '暂无' + (filter === 'all' ? '' : scope) + '历史记录' : error ? '' : '正在读取记录…'}
        </div>
      ) : (
        <div className="hash-history">
          <div className="history-side">
            <div className="history-list" aria-label="哈希历史记录">
              {rows.map((row) => (
                <button
                  key={row.id}
                  aria-pressed={current.id === row.id}
                  title={row.kind === 'file' ? row.path : summary(row)}
                  onClick={() => select(row.id)}
                >
                  <span className="record-heading">
                    {row.kind === 'file' ? (
                      <File size={15} aria-label="文件" />
                    ) : (
                      <Type size={15} aria-label="文本" />
                    )}
                    <b>{summary(row)}</b>
                    {row.status !== 'available' && <FileStatus row={row} />}
                  </span>
                  <small className="muted">
                    {date.format(row.created)}　{row.bytes.toLocaleString()} 字节
                  </small>
                </button>
              ))}
            </div>
            {pages > 1 && (
              <div className="flat-row history-pages">
                <button disabled={!page} onClick={() => show(filter, page - 1)}>
                  上一页
                </button>
                {page + 1} / {pages}
                <button disabled={page + 1 >= pages} onClick={() => show(filter, page + 1)}>
                  下一页
                </button>
              </div>
            )}
          </div>
          <div className="history-detail">
            <div className="flat-row">
              <b>{current.kind === 'file' ? '文件哈希' : '文本哈希'}</b>
              <FileStatus row={current} />
              <span className="space" />
              <button
                className="error"
                disabled={saving}
                onClick={() => setConfirm({ action: 'delete', id: current.id })}
              >
                <Trash2 size={14} />
                删除记录
              </button>
            </div>
            <div className="muted">
              {date.format(current.created)}　{current.bytes.toLocaleString()} 字节
            </div>
            <div className="history-source">
              <small className="muted">
                {current.kind === 'file'
                  ? '原文件路径'
                  : current.truncated
                    ? '文本预览（前 ' + previewLimit + ' 个字符）'
                    : '文本预览'}
              </small>
              <pre>{current.kind === 'file' ? current.path : current.preview || '空文本'}</pre>
            </div>
            {current.status === 'missing' && (
              <small className="error">原路径下找不到文件，可能已删除或移动。以下为计算时的结果。</small>
            )}
            {current.status === 'changed' && (
              <small className="warning">文件大小或修改时间已变更，以下为计算时的结果。</small>
            )}
            <HashResults result={current} expected={expected} verify={verify} />
          </div>
        </div>
      )}
      {confirm && (
        <FlatDialog
          title={confirm.action === 'delete' ? '删除记录' : clearLabel}
          onCancel={() => setConfirm(undefined)}
          onOk={remove}
          okDisabled={saving}
        >
          <div className="flat-description">
            {confirm.action === 'delete' ? '确定删除这条哈希记录吗？' : '确定清空' + scope + '哈希记录吗？'}
            此操作无法撤销，原文件会保留。
          </div>
        </FlatDialog>
      )}
    </>
  )
}
