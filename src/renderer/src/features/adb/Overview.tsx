import { useMemo, useState } from 'react'
import Grid from 'luna-data-grid/react'
import 'luna-data-grid/css'
import './overview.scss'
import {
  Camera,
  Copy,
  Terminal,
  RotateCcw,
  LockOpen,
  ArrowDownUp,
  Gamepad2,
  RefreshCw,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Trash2,
  ArrowLeft,
  Circle,
  Square,
  Volume1,
  Volume2,
  Power,
  Smartphone,
  Microchip,
  Monitor
} from 'lucide-react'
import { RecordingsButton, type RecordingLibrary } from './LocalRecordings'
import { Screen } from './Screen'
import { useScreenRecorder } from './ScreenRecorder'
import { FlatDialog } from '../../components/FlatDialog'
import { bridge, FieldDialog, reason, Status, useAdbTheme, useRead } from './common'

const groups = [
  {
    title: '设备信息',
    icon: Smartphone,
    keys: ['序列号', '品牌', '型号', '设备名', 'Android 版本', 'API 级别', '内核', 'IP 地址']
  },
  {
    title: '硬件与存储',
    icon: Microchip,
    keys: ['处理器', 'CPU 架构', '核心数', '内存', '存储', '电量', '运行时间']
  },
  { title: '显示', icon: Monitor, keys: ['物理分辨率', '当前分辨率', '屏幕密度', '字体缩放'] }
]
interface HostControls {
  busy: boolean
  action: (kind: 'openAdbCli' | 'restartAdb' | 'rootMode') => Promise<void>
}
export function HostButtons({ busy, action }: HostControls) {
  return (
    <>
      <button title="ADB 命令行" disabled={busy} onClick={() => action('openAdbCli')}>
        <Terminal />
      </button>
      <button title="重启 ADB 服务" disabled={busy} onClick={() => action('restartAdb')}>
        <RotateCcw />
      </button>
    </>
  )
}

export interface OverviewControls extends HostControls {
  library: RecordingLibrary
}

export function Overview({ busy, action, library }: OverviewControls) {
  const s = useRead('overview')
  const [modal, show] = useState('')
  const recorder = useScreenRecorder(s, library, busy)
  const rooted = s.data?.adbUid === '0'
  const values: Record<string, string> = { ...s.data, 序列号: s.serial }
  return (
    <>
      <div className="adb-bar overview-tools">
        <HostButtons busy={busy || s.busy} action={action} />
        <button
          aria-label="Root 模式"
          title={rooted ? 'Root 模式已开启' : 'Root 模式'}
          aria-pressed={rooted}
          disabled={busy || s.busy || s.reading || rooted}
          onClick={() => action('rootMode')}
        >
          <LockOpen />
        </button>
        <button title="端口映射" disabled={busy || recorder.recording} onClick={() => show('port')}>
          <ArrowDownUp />
        </button>
        <button title="遥控器" disabled={busy || recorder.recording} onClick={() => show('remote')}>
          <Gamepad2 />
        </button>
        <i />
        <button title="截图" disabled={busy || recorder.recording} onClick={() => show('screenshot')}>
          <Camera />
        </button>
        {recorder.button}
        <RecordingsButton library={library} disabled={recorder.recording} />
        <span className="spacer" />
        <button
          className="font-adjust"
          disabled={busy || s.busy || recorder.recording}
          onClick={() => show('font')}
        >
          字体缩放
        </button>
        <button title="刷新" disabled={busy || s.busy || s.reading} onClick={s.refresh}>
          <RefreshCw />
        </button>
      </div>
      {recorder.feedback}
      {recorder.dialog}
      {modal === 'screenshot' && (
        <FlatDialog title="截图预览" width={820} onCancel={() => show('')}>
          <div className="screenshot-preview">
            <Screen />
          </div>
        </FlatDialog>
      )}
      <div className="adb-scroll">
        <div className="adb-overview">
          {groups.map(({ title, icon: Icon, keys }) => (
            <section key={title}>
              <h3>
                <Icon size={16} />
                {title}
              </h3>
              {keys.map((key) => (
                <div key={key}>
                  <span>{key}</span>
                  <span>{values[key] || '—'}</span>
                  <button title={'复制' + key} onClick={() => window.desktop.copyText(values[key] || '')}>
                    <Copy size={13} />
                  </button>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
      <Status state={s}>{s.serial}</Status>
      {modal === 'font' && (
        <FieldDialog
          title="字体缩放"
          initial={values.字体缩放 || '1.0'}
          description="设置设备系统字体倍数，范围为 0.5 至 2，默认值为 1。"
          submit={(v) => s.run('font', v, '', true)}
          close={() => show('')}
        />
      )}
      {modal === 'remote' && <Remote serial={s.serial} close={() => show('')} />}
      {modal === 'port' && <Ports close={() => show('')} />}
    </>
  )
}

const portColumns = [
  { id: 'local', title: '本地（电脑）' },
  { id: 'remote', title: '远程（设备）' }
].map((col) => ({
  ...col,
  sortable: true,
  comparator: (a: string, b: string) => Number(a.slice(4)) - Number(b.slice(4))
}))

function Ports({ close }: { close: () => void }) {
  const theme = useAdbTheme()
  const [mode, setMode] = useState('forward')
  const [local, setLocal] = useState('')
  const [remote, setRemote] = useState('')
  const [selected, select] = useState('')
  const s = useRead('ports', mode)
  const forward = mode === 'forward'
  const rows = useMemo(
    () =>
      (s.data || []).map((line) => {
        const [, a, b] = line.split(' ')
        return { source: a, local: 'tcp:' + (forward ? a : b), remote: 'tcp:' + (forward ? b : a) }
      }),
    [s.data, forward]
  )
  const locked = s.busy || s.reading
  const ports = [local, remote].map((value) => value.trim().replace(/^tcp:/, ''))
  const ready = ports.every((port) => /^\d{1,5}$/.test(port) && Number(port) > 0 && Number(port) <= 65535)
  function add() {
    if (locked || !ready) return
    const endpoints = forward ? ports : [...ports].reverse()
    void s.run('mapPort', mode, endpoints.join(' '), true)
  }
  return (
    <FlatDialog title="端口映射" onCancel={close} width={550}>
      <div className="device-panel overview-ports">
        <form
          className="device-toolbar"
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
        >
          <select
            aria-label="映射方向"
            value={mode}
            disabled={s.busy}
            onChange={(e) => {
              select('')
              setMode(e.target.value)
              s.refresh()
            }}
          >
            <option value="forward">端口转发</option>
            <option value="reverse">反向转发</option>
          </select>
          <input
            placeholder="本地端口"
            aria-label="本地端口"
            value={local}
            onChange={(e) => setLocal(e.target.value)}
          />
          <span aria-hidden="true">{forward ? '→' : '←'}</span>
          <input
            placeholder="远程端口"
            aria-label="远程端口"
            value={remote}
            onChange={(e) => setRemote(e.target.value)}
          />
          <button type="submit" disabled={locked || !ready}>
            添加
          </button>
          <span className="spacer" />
          <button
            type="button"
            title="移除映射"
            disabled={locked || !rows.some((r) => r.source === selected)}
            onClick={() => s.run('unmapPort', mode, selected, true)}
          >
            <Trash2 />
          </button>
          <button type="button" title="刷新映射" disabled={locked} onClick={s.refresh}>
            <RefreshCw />
          </button>
        </form>
        <div className="device-list">
          <Grid
            key={mode}
            theme={theme}
            columns={portColumns}
            data={rows}
            uniqueId="source"
            selectable
            onSelect={(node) => select(String((Array.isArray(node) ? node[0] : node).data.source))}
            onDeselect={() => select('')}
          />
          {!rows.length && !s.reading && !s.error && <span className="device-placeholder">暂无映射</span>}
        </div>
        <Status state={s}>
          {(local || remote) && !ready ? '请输入 1–65535 之间的 TCP 端口号' : '共 ' + rows.length + ' 条映射'}
        </Status>
      </div>
    </FlatDialog>
  )
}

function Remote({ serial, close }: { serial: string; close: () => void }) {
  const [error, fail] = useState('')
  function press(key: string) {
    fail('')
    bridge.run(serial, 'key', key).catch((e) => fail(reason(e)))
  }
  return (
    <FlatDialog title="遥控器" onCancel={close} width={380}>
      <div className="overview-remote">
        <div className="remote-row">
          <button title="电源" onClick={() => press('26')}>
            <Power />
          </button>
          <button title="音量减" onClick={() => press('25')}>
            <Volume1 />
          </button>
          <button title="音量加" onClick={() => press('24')}>
            <Volume2 />
          </button>
        </div>
        <div className="direction-pad">
          <button title="上" onClick={() => press('19')}>
            <ChevronUp />
          </button>
          <button title="右" onClick={() => press('22')}>
            <ChevronRight />
          </button>
          <button title="下" onClick={() => press('20')}>
            <ChevronDown />
          </button>
          <button title="左" onClick={() => press('21')}>
            <ChevronLeft />
          </button>
          <button title="确认" aria-label="确认" onClick={() => press('23')}>
            OK
          </button>
        </div>
        <div className="remote-row">
          <button title="主页" onClick={() => press('3')}>
            <Circle />
          </button>
          <button title="返回" onClick={() => press('4')}>
            <ArrowLeft />
          </button>
          <button title="最近任务" onClick={() => press('187')}>
            <Square />
          </button>
        </div>
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
    </FlatDialog>
  )
}
