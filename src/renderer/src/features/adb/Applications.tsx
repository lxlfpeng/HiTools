import { useLayoutEffect, useState } from 'react'
import { Box, Download, Play, Square, PackagePlus, LayoutGrid, List } from 'lucide-react'
import type { Package } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { bytes, Filter, matches, Refresh, Status, useRead } from './common'

function Icon({ app }: { app: Package }) {
  return app.icon ? (
    <img width="24" height="24" alt="" src={'data:image/png;base64,' + app.icon} />
  ) : (
    <Box size={22} />
  )
}
const date = (ms?: number) => (ms ? new Date(ms).toLocaleString() : '—')
function details(app: Package) {
  return Object.entries({
    包名: app.id,
    版本: app.version,
    状态: app.enabled ? '已启用' : '已禁用',
    系统应用: app.system ? '是' : '否',
    '最低 SDK': app.minSdk,
    '目标 SDK': app.targetSdk,
    首次安装: date(app.installed),
    最后更新: date(app.updated),
    'APK 大小': bytes(app.apkSize),
    应用大小: bytes(app.appSize),
    数据大小: bytes(app.dataSize),
    缓存大小: bytes(app.cacheSize),
    '签名 MD5': app.signature
  })
    .map(([k, v]) => k + '　' + (v ?? '—'))
    .join('\n')
}
export function Applications() {
  const [all, setAll] = useState(false)
  const [grid, setGrid] = useState(false)
  const [query, setQuery] = useState('')
  const [id, select] = useState('')
  const [info, show] = useState<Package>()
  const s = useRead('apps', all ? 'all' : 'user')
  const user = s.data?.user
  useLayoutEffect(() => {
    select('')
    show(undefined)
  }, [user])
  const list = (s.data?.rows || [])
    .filter((app) => matches(app.id + ' ' + (app.label || ''), query))
    .sort((a, b) => (a.label || a.id).localeCompare(b.label || b.id, 'zh-CN'))
  const app = list.find((a) => a.id === id)
  const disabled = s.busy || !app || s.reading
  function handlers(a: Package) {
    return {
      onClick: () => select(a.id),
      onDoubleClick: () => show(a),
      'aria-selected': a.id === id
    }
  }
  return (
    <>
      <div className="adb-bar">
        <Filter value={query} set={setQuery} placeholder="过滤名称或包名" />
        <label>
          <input
            type="checkbox"
            checked={all}
            onChange={(e) => {
              setAll(e.target.checked)
              select('')
            }}
          />
          系统应用
        </label>
        <Refresh state={s} />
        <button disabled={s.busy || s.reading || !user} onClick={() => s.run('install', '', user, true)}>
          <PackagePlus size={15} />
          安装 APK
        </button>
        <span className="spacer" />
        <button title="列表视图" aria-pressed={!grid} onClick={() => setGrid(false)}>
          <List size={16} />
        </button>
        <button title="图标视图" aria-pressed={grid} onClick={() => setGrid(true)}>
          <LayoutGrid size={16} />
        </button>
      </div>
      <div className="adb-bar">
        <button disabled={disabled} onClick={() => show(app)}>
          应用信息
        </button>
        <button disabled={disabled || !app?.enabled} onClick={() => s.run('launch', id, user)}>
          <Play size={14} />
          启动
        </button>
        <button disabled={disabled} onClick={() => s.run('stop', id, user)}>
          <Square size={13} />
          停止
        </button>
        <button
          disabled={disabled}
          onClick={() => s.run(app?.enabled ? 'disable' : 'enable', id, user, true)}
        >
          {app?.enabled === false ? '启用' : '禁用'}
        </button>
        <button disabled={disabled} onClick={() => s.run('clear', id, user, true)}>
          清除数据
        </button>
        <button disabled={disabled} onClick={() => s.run('exportApk', id, user)}>
          <Download size={14} />
          导出 APK
        </button>
        <button disabled={disabled} onClick={() => s.run('uninstall', id, user, true)}>
          卸载
        </button>
      </div>
      <div className="adb-scroll">
        {grid ? (
          <div className="adb-grid">
            {list.map((a) => (
              <button key={a.id} title={a.id} {...handlers(a)}>
                <Icon app={a} />
                <span>{a.label || a.id}</span>
              </button>
            ))}
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>名称</th>
                <th>包名</th>
                <th>版本</th>
                <th>状态</th>
                <th>应用</th>
                <th>数据</th>
                <th>缓存</th>
                <th>最后更新</th>
              </tr>
            </thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} {...handlers(a)}>
                  <td>
                    <div className="adb-cell">
                      <Icon app={a} />
                      {a.label || a.id}
                    </div>
                  </td>
                  <td>{a.id}</td>
                  <td>{a.version || '—'}</td>
                  <td>{a.enabled ? '已启用' : '已禁用'}</td>
                  <td>{bytes(a.appSize)}</td>
                  <td>{bytes(a.dataSize)}</td>
                  <td>{bytes(a.cacheSize)}</td>
                  <td>{date(a.updated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!list.length && (
          <p className="adb-placeholder">
            {s.reading
              ? '正在读取应用信息…'
              : s.error || (!all ? '未找到应用，可勾选「系统应用」查看全部' : '未找到应用')}
          </p>
        )}
      </div>
      <Status state={s}>
        {user && '用户 ' + user + '　'}
        {list.length} 个应用　{app?.id}
      </Status>
      {s.active && info && <PackageDialog key={info.id} info={info} close={() => show(undefined)} />}
    </>
  )
}

function PackageDialog({ info, close }: { info: Package; close: () => void }) {
  const [expanded, expand] = useState(false)
  const state = useRead('appInfo', info.id, 0, !expanded)
  return (
    <FlatDialog title={info.label || info.id} width={600} onCancel={close}>
      <div className="adb-bar">
        <button onClick={() => window.desktop.copyText(info.id)}>复制包名</button>
        <button onClick={() => expand(!expanded)}>{expanded ? '收起详情' : '查看系统详情'}</button>
      </div>
      <pre className="flat-description">
        {expanded ? state.error || state.data || '正在读取…' : details(info)}
      </pre>
    </FlatDialog>
  )
}
export function Processes() {
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState(false)
  const [key, select] = useState('')
  const [auto, setAuto] = useState(true)
  const s = useRead('processes', '', auto ? 5000 : 0)
  const user = s.data?.user
  useLayoutEffect(() => select(''), [user])
  const list = (s.data?.rows || []).filter(
    (p) => (!only || p.pkg) && matches([p.pid, p.name, p.user].join(' '), query)
  )
  const current = list.find((p) => p.identity === key)
  return (
    <>
      <div className="adb-bar">
        <Filter value={query} set={setQuery} placeholder="过滤进程、PID 或用户" />
        <label>
          <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />
          仅应用进程
        </label>
        <label>
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          自动刷新
        </label>
        <Refresh state={s} />
        <button
          disabled={s.busy || !current?.pkg}
          onClick={() => s.run('stopProcess', current?.identity, user, true)}
        >
          停止应用
        </button>
      </div>
      <div className="adb-scroll">
        <table>
          <thead>
            <tr>
              <th>进程名</th>
              <th>PID</th>
              <th>用户</th>
              <th>内存 ↓</th>
              <th>CPU 时间</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.pid} aria-selected={p === current} onClick={() => select(p.identity)}>
                <td>{p.name}</td>
                <td>{p.pid}</td>
                <td>{p.user}</td>
                <td>{bytes(p.rss)}</td>
                <td>{p.time}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Status state={s}>
        {user && '用户 ' + user + '　'}
        {list.length} 个进程　{current?.pkg}
      </Status>
    </>
  )
}
