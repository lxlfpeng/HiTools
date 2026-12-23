import { useEffect } from 'react'
import { Switch } from 'antd'
import { ArrowUpCircle, CheckCircle2, Download, ExternalLink } from 'lucide-react'
import { create } from 'zustand'
import type { UpdateAction, UpdateState } from '../../../shared/appUpdates'
import { useApp } from '../store'
import { FlatDialog, alertUser } from './FlatDialog'
import logo from '../assets/hitools.png'
import '../styles/appUpdates.scss'

const useUpdates = create<{ state: UpdateState; visible: boolean }>(() => ({
  state: { phase: 'idle', checked: 0 },
  visible: false
}))
const show = () => useUpdates.setState({ visible: true })
async function run(action: UpdateAction) {
  try {
    const state = await window.desktop.updates.run(action)
    if (action === 'status') useUpdates.setState({ state })
    if (action === 'check' && state.release && !state.checkError && useApp.getState().dialog === 'settings')
      show()
    if (action === 'later' || action === 'skip') useUpdates.setState({ visible: !!state.error })
  } catch {
    if (action !== 'status') alertUser('无法完成更新操作', '请重试或前往 GitHub 发布页。')
  }
}

function releaseLabel(state: UpdateState) {
  if (state.phase === 'downloading') return '正在下载 ' + state.percent + '%'
  if (state.phase === 'ready' || state.phase === 'opening') return '安装包已就绪'
  return '发现新版本 v' + state.release?.version
}

export function UpdateSettings() {
  const { prefs, version, update } = useApp()
  const { state } = useUpdates()
  const { checked, phase, release, checkError } = state
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'opening'
  return (
    <>
      <div className="option">
        <span>
          自动检查 HiTools 更新<small>启动后访问 GitHub，每 24 小时最多一次</small>
        </span>
        <Switch
          aria-label="自动检查 HiTools 更新"
          checked={prefs.autoCheckUpdates}
          onChange={(autoCheckUpdates) => update({ autoCheckUpdates })}
        />
      </div>
      <div className="update-about">
        <div className="option">
          <img width={38} src={logo} alt="" />
          <span>
            HiTools<small>版本 {version}</small>
          </span>
        </div>
        <button className="check-update" disabled={busy} onClick={() => run('check')}>
          {phase === 'checking' ? '正在检查…' : '检查更新'}
        </button>
      </div>
      <div className="update-status" role="status">
        <span>
          {checked
            ? '上次检查 ' +
              new Date(checked).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })
            : '尚未检查'}
        </span>
        {phase === 'current' && <span>已是最新版本</span>}
        {release && <button onClick={show}>{releaseLabel(state)}</button>}
        {checkError && (
          <>
            <button onClick={() => run('releases')}>
              前往发布页 <ExternalLink size={12} />
            </button>
            <p>{checkError}</p>
          </>
        )}
      </div>
    </>
  )
}

function ReleaseNotes({ notes }: { notes: string }) {
  // Render a small, text-only subset of the project's Markdown release notes.
  const body = notes
    .split(/^###+\s+下载\s*$/m)[0]
    .replace(/^##?\s+HiTools\s+v[\d.]+\s*/i, '')
    .trim()
  return (
    <div className="update-notes" tabIndex={0}>
      {(body || '发布页暂未提供更新说明。').split(/\r?\n/).map((line, i) => {
        const text = line.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')
        if (/^#{1,6} /.test(text)) return <strong key={i}>{text.replace(/^#+ /, '')}</strong>
        return text && <p key={i}>{text.replace(/^[-*] /, '• ')}</p>
      })}
    </div>
  )
}

export function AppUpdates() {
  const { state, visible } = useUpdates()
  const version = useApp((s) => s.version)
  const { release, phase, percent, error } = state
  useEffect(() => {
    const off = window.desktop.updates.listen((next) => {
      useUpdates.setState({ state: next })
      const app = useApp.getState()
      if (
        next.remind &&
        app.prefs.autoCheckUpdates &&
        app.routes[app.cursor] === 'home' &&
        document.hasFocus() &&
        !document.querySelector('dialog[open],.flat-overlay,[role=dialog],input:focus,textarea:focus')
      )
        show()
    })
    void run('status')
    return off
  }, [])
  if (!release) return null
  const downloading = phase === 'downloading'
  const ready = phase === 'ready' || phase === 'opening'
  const linux = window.desktop.platform === 'linux'
  const hide = () => useUpdates.setState({ visible: false })
  const label = releaseLabel(state)
  return (
    <>
      <button className="nav update-nav" title={label} aria-label={label} onClick={show}>
        <ArrowUpCircle />
        <span>{label}</span>
      </button>
      {visible && (
        <FlatDialog width={490} title="HiTools 软件更新" onCancel={hide}>
          <div className="update-summary">
            <img src={logo} width={46} alt="" />
            <div>
              <strong>发现新版本 v{release.version}</strong>
              <p>
                当前 v{version} · {release.name.split('-').slice(2).join('-')} ·{' '}
                {(release.size / 1048576).toFixed(1)} MB
              </p>
            </div>
          </div>
          <ReleaseNotes notes={release.notes} />
          <div className="update-detail" role="status">
            {downloading ? (
              <>
                <progress value={percent} max={100} />
                <span>{percent === 100 ? '正在校验…' : percent + '%'}</span>
              </>
            ) : ready ? (
              <>
                <CheckCircle2 size={15} />
                {phase === 'opening' ? '正在重新校验…' : 'SHA-256 校验通过，已保存到下载文件夹。'}
              </>
            ) : (
              <button onClick={() => run('releases')}>
                在 GitHub 查看发布说明 <ExternalLink size={13} />
              </button>
            )}
          </div>
          {error && <p className="update-error">{error}</p>}
          {ready && (
            <p className="update-warning">
              {linux
                ? '请退出 HiTools 后，手动替换原 AppImage。'
                : '请先保存工作。打开安装包后，由你确认安装。'}
            </p>
          )}
          <div className="flat-buttons update-actions">
            {downloading ? (
              <>
                <button onClick={() => run('cancel')}>取消下载</button>
                <button onClick={hide}>后台下载</button>
              </>
            ) : ready ? (
              <>
                <button onClick={hide}>稍后处理</button>
                <button className="flat-ok" disabled={phase === 'opening'} onClick={() => run('open')}>
                  {linux ? '显示安装包' : '打开安装包'}
                </button>
              </>
            ) : (
              <>
                <button onClick={() => run('skip')}>跳过此版本</button>
                <button onClick={() => run('later')}>稍后提醒</button>
                <button className="flat-ok" onClick={() => run('download')}>
                  <Download size={14} />
                  立即下载
                </button>
              </>
            )}
          </div>
        </FlatDialog>
      )}
    </>
  )
}
