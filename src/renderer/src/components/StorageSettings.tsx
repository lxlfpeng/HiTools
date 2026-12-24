import { useEffect, useState } from 'react'
import { ChevronRight, FolderOpen, RefreshCw, ShieldCheck } from 'lucide-react'
import type { StorageGroup, StorageReport } from '../../../shared/storage'
import type { Settings } from '../../../shared/settings'
import { cache } from '../features/stats/cache'
import { useApp } from '../store'
import { FlatDialog } from './FlatDialog'
import '../styles/storage.scss'

const api = window.desktop.storage
const groups = {
  database: ['应用统计缓存', 'var(--primary)'],
  runtime: ['网页与代码缓存', '#16a39d'],
  performance: ['性能录制历史', '#d99839'],
  hash: ['哈希历史', '#a277d6'],
  session: ['JSON 会话快照', '#689a54'],
  temporary: ['临时工作文件', '#ce7081'],
  graphics: ['图形缓存', '#748baa'],
  other: ['设置、规则及其他', '#9a9fa9']
} satisfies Record<StorageGroup, [string, string]>
const keys = Object.keys(groups) as StorageGroup[]
type Limit = Settings['statsCacheLimit']
type Action = 'database' | 'runtime' | 'both'
const titles = { database: '清理应用统计缓存', runtime: '清理网页与代码缓存', both: '清理两项缓存' }
const size = (n: number) => {
  const i = n < 1024 ? 0 : n < 1048576 ? 1 : n < 1073741824 ? 2 : 3
  return (n / 1024 ** i).toFixed(i ? 2 : 0) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][i]
}

export function StorageSettings() {
  const [open, show] = useState(false)
  return (
    <>
      <div className="option">
        <span>
          存储管理<small>查看本机占用，管理缓存和历史记录</small>
        </span>
        <button className="storage-open" aria-label="存储管理" onClick={() => show(true)}>
          管理
          <ChevronRight size={14} />
        </button>
      </div>
      {open && <Storage close={() => show(false)} />}
    </>
  )
}

function Storage({ close }: { close: () => void }) {
  const [report, setReport] = useState<StorageReport>()
  const [count, setCount] = useState<number>()
  const [busy, setBusy] = useState(true)
  const [message, notify] = useState('')
  const [error, fail] = useState('')
  const [confirm, ask] = useState<Action | Limit>()
  const { prefs, update, go, show, failed } = useApp()
  const limit = prefs.statsCacheLimit
  const total = report && keys.reduce((sum, key) => sum + report.bytes[key], 0)
  async function refresh(message = '', problem = '') {
    setBusy(true)
    notify('')
    fail('')
    try {
      const [data, rows] = await Promise.all([api.inspect(), cache.count().catch(() => undefined)])
      setReport(data)
      setCount(rows)
      notify(message)
      fail(problem || (rows == null ? '无法读取应用统计缓存。' : ''))
    } catch {
      fail(problem || '无法统计本机占用，请刷新重试。')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const canStats = !!count
  const canRuntime = !!report?.bytes.runtime && !report.unsafeRuntime
  async function apply() {
    if (confirm == null || busy) return
    ask(undefined)
    setBusy(true)
    const done: string[] = []
    const errors: string[] = []
    if (typeof confirm === 'number') {
      update({ statsCacheLimit: confirm })
      try {
        await cache.trim()
        done.push('已应用自动清理设置')
      } catch {
        errors.push('本次自动清理未完成，请稍后重试')
      }
    } else {
      if (confirm !== 'runtime') {
        try {
          await cache.clear()
          done.push('已清理应用统计缓存')
        } catch {
          errors.push('应用统计缓存未清理，请在扫描结束后重试')
        }
      }
      if (confirm !== 'database') {
        try {
          await api.clearRuntime()
          done.push('已清理网页与代码缓存')
        } catch {
          errors.push('网页与代码缓存清理未完成')
        }
      }
    }
    await refresh(done.join('，'), errors.join('，'))
  }
  function history(id: 'hash' | 'adb') {
    show(null)
    useApp.setState({ historyTarget: id })
    go(id)
  }
  function action(key: StorageGroup) {
    if (key === 'database' || key === 'runtime')
      return (
        <button
          disabled={busy || !(key === 'database' ? canStats : canRuntime)}
          aria-label={titles[key]}
          onClick={() => ask(key)}
        >
          清理
        </button>
      )
    if (key === 'performance' || key === 'hash')
      return (
        <button
          disabled={busy}
          aria-label={'管理' + groups[key][0]}
          onClick={() => history(key === 'hash' ? 'hash' : 'adb')}
        >
          管理
        </button>
      )
    return <span className="storage-muted">保留</span>
  }
  return (
    <FlatDialog width={530} title="存储管理" onCancel={close}>
      <div className="storage">
        <div className="storage-head">
          <div>
            本机应用数据 <strong>{total == null ? '—' : size(total)}</strong>
          </div>
          <button disabled={busy} onClick={() => void refresh()}>
            <RefreshCw size={13} />
            {busy ? '处理中…' : '刷新'}
          </button>
        </div>
        <div className="storage-bar" aria-hidden>
          {!!total &&
            report &&
            keys.map((key) => (
              <span key={key} style={{ flexGrow: report.bytes[key], background: groups[key][1] }} />
            ))}
        </div>
        <div className="storage-list">
          {keys.map((key) => (
            <div className="storage-row" key={key}>
              <i style={{ background: groups[key][1] }} />
              <span>
                {groups[key][0]}
                {key === 'database' && count != null && <small> {count} 条</small>}
              </span>
              <span>{report ? size(report.bytes[key]) : '—'}</span>
              {action(key)}
            </div>
          ))}
        </div>
        <p className="storage-muted">
          仅统计当前配置目录。应用统计显示整个本地数据库的大小，清理时只移除扫描缓存，磁盘空间可能稍后释放。
        </p>
        {report?.partial && <p className="storage-error">部分文件无法读取，已跳过。</p>}
        {report?.unsafeRuntime && (
          <p className="storage-error">运行缓存目录存在链接或无法核验，已停用该项清理。</p>
        )}
        <div className="storage-policy">
          <span>
            自动清理应用统计缓存<small>保留 30 天，超过估算上限时优先清理旧记录</small>
          </span>
          <select
            aria-label="自动清理应用统计缓存"
            value={limit}
            disabled={busy}
            onChange={(e) => {
              const next = Number(e.target.value) as Limit
              if (next) ask(next)
              else {
                update({ statsCacheLimit: 0 })
                notify('已关闭自动清理')
              }
            }}
          >
            <option value={0}>关闭</option>
            {[100, 200, 500].map((n) => (
              <option value={n} key={n}>
                {n} MiB
              </option>
            ))}
          </select>
        </div>
        <div className="storage-safe">
          <ShieldCheck size={15} />
          清理缓存会保留历史记录、文档、附件、安装包和导出文件。
        </div>
        {message && <p role="status">{message}</p>}
        {(error || failed) && (
          <p role="alert" className="storage-error">
            {error || '设置未能保存，重启后可能失效。'}
          </p>
        )}
        <div className="storage-actions">
          <button onClick={() => void api.downloads().catch(() => fail('无法打开下载目录。'))}>
            <FolderOpen size={15} />
            打开下载目录
          </button>
          <button
            disabled={busy || !(canRuntime || canStats)}
            className="storage-primary"
            onClick={() => ask(canRuntime && canStats ? 'both' : canStats ? 'database' : 'runtime')}
          >
            清理缓存
          </button>
        </div>
      </div>
      {confirm != null && (
        <FlatDialog
          title={typeof confirm === 'number' ? '开启自动清理' : titles[confirm]}
          onCancel={() => ask(undefined)}
          onOk={() => void apply()}
          okLabel={typeof confirm === 'number' ? '应用' : '确认清理'}
        >
          <div className="flat-description">
            {typeof confirm === 'number' ? (
              <p>
                现在、启动时及扫描结束后，删除写入已满 30 天的应用统计缓存，并按写入时间将估算容量控制在{' '}
                {confirm} MiB 内。旧版未标日期的记录从本次开启起计时。
              </p>
            ) : (
              <>
                {confirm !== 'runtime' && (
                  <p>清理所有设备的应用统计缓存（{count} 条）。当前结果会保留，下次扫描需要重新读取。</p>
                )}
                {confirm !== 'database' && <p>清理网页与代码缓存。下次加载时会重新生成。</p>}
              </>
            )}
            <p>历史记录和已保存的文件均会保留。</p>
          </div>
        </FlatDialog>
      )}
    </FlatDialog>
  )
}
