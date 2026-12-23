import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import Grid from 'luna-data-grid/react'
import 'luna-data-grid/css'
import './overview.scss'
import {
  Copy,
  Settings,
  BatteryCharging,
  Bug,
  Ellipsis,
  Pencil,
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
import { overviewGroups, type OverviewField, type QuickSetting } from '../../../../shared/adbOverview'
import { QuickSettings } from './QuickSettings'
import { OverviewIcon } from './OverviewIcon'
import { HistoryButton, type CaptureLibrary } from './CaptureHistory'
import { Screen } from './Screen'
import { useScreenRecorder } from './ScreenRecorder'
import { FlatDialog } from '../../components/FlatDialog'
import { at, Menu, type Popup } from '../../components/widgets'
import { bridge, FieldDialog, reason, Status, useAdbTheme, useRead } from './common'

const groupIcons = {
  设备信息: Smartphone,
  系统信息: Settings,
  硬件与存储: Microchip,
  显示信息: Monitor,
  电池与网络: BatteryCharging,
  开发与调试: Bug
}

interface HostControls {
  busy: boolean
  action: (kind: 'openAdbCli' | 'rootMode') => Promise<void>
}
export function AdbCliButton({ busy, action }: HostControls) {
  return (
    <button title="ADB 命令行" disabled={busy} onClick={() => action('openAdbCli')}>
      <OverviewIcon name="terminal" />
    </button>
  )
}

export interface OverviewControls extends HostControls {
  library: CaptureLibrary
}

export function Overview({ busy, action, library }: OverviewControls) {
  const s = useRead('overview')
  const [modal, show] = useState('')
  const [popup, menu] = useState<Popup>()
  const recorder = useScreenRecorder(s, library, busy)
  const rooted = s.data?.adbUid === '0'
  const locked = busy || s.busy || s.reading
  const value = (key: OverviewField) => s.data?.[key] || '—'
  function changeSetting(key: QuickSetting, next: string, label: string) {
    if (!s.data || locked || recorder.recording) return
    const version = s.sessionId + ':' + s.data.当前用户
    void s.perform(async () => {
      const actual = await bridge.run(s.serial, 'quickSetting', key, next, version)
      s.updateData((data) => ({
        ...data,
        quick: { ...data.quick, [key]: actual },
        ...(key === 'night' ? { 深色模式: actual === 'yes' ? '已开启' : '未开启' } : {})
      }))
      return label + '已更新'
    })
  }
  function copy(field?: OverviewField) {
    const content = field
      ? value(field)
      : overviewGroups
          .map(({ title, keys }) =>
            ['【' + title + '】', ...keys.map((key) => key + '：' + value(key))].join('\n')
          )
          .join('\n\n')
    void s.perform(async () => {
      await window.desktop.copyText(content)
      return '已复制' + (field || '全部设备信息')
    })
  }
  return (
    <>
      <div className="adb-bar overview-tools">
        <AdbCliButton busy={busy || s.busy} action={action} />
        <button title="截图" disabled={busy || recorder.recording} onClick={() => show('screenshot')}>
          <OverviewIcon name="screenshot" />
        </button>
        {recorder.button}
        <HistoryButton library={library} disabled={recorder.recording} />
        <button
          title="更多操作"
          aria-haspopup="menu"
          aria-expanded={!!popup}
          disabled={locked || recorder.recording}
          onClick={(e) =>
            menu(
              at(e.currentTarget, [
                { title: '端口映射', run: () => show('port') },
                { title: '遥控器', run: () => show('remote') },
                null,
                {
                  title: rooted ? 'Root 模式已开启' : 'Root 模式',
                  disabled: rooted,
                  run: () => action('rootMode')
                }
              ])
            )
          }
        >
          <Ellipsis aria-hidden="true" />
        </button>
        <span className="spacer" />
        <button title="复制全部设备信息" disabled={locked || !s.data} onClick={() => copy()}>
          <Copy aria-hidden="true" />
        </button>
        <button title="刷新" disabled={locked} onClick={s.refresh}>
          <RefreshCw />
        </button>
      </div>
      {s.active &&
        popup &&
        createPortal(<Menu popup={popup} close={() => menu(undefined)} />, document.querySelector('.shell')!)}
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
        {s.data && (
          <QuickSettings
            settings={s.data.quick}
            change={changeSetting}
            locked={locked || recorder.recording}
            user={s.data.当前用户}
          />
        )}
        <div className="adb-overview">
          {overviewGroups.map(({ title, keys }) => {
            const Icon = groupIcons[title]
            return (
              <section key={title}>
                <h3>
                  <Icon size={16} />
                  {title}
                </h3>
                {keys.map((key) => {
                  const text = value(key)
                  const percent = key === '内存' || key === '内部存储' ? s.data?.usage[key] : undefined
                  return (
                    <div key={key}>
                      <span>{key}</span>
                      {key === '字体缩放' ? (
                        <button
                          className="font-adjust"
                          title="调整字体缩放"
                          aria-label="字体缩放"
                          disabled={locked || recorder.recording}
                          onClick={() => show('font')}
                        >
                          {text}
                          <Pencil size={12} />
                        </button>
                      ) : (
                        <span className="overview-value" title={text}>
                          {text}
                          {percent !== undefined && (
                            <progress aria-label={key + '使用率'} max={100} value={percent} />
                          )}
                        </span>
                      )}
                      <button
                        title={'复制' + key}
                        disabled={locked || text === '—'}
                        onClick={() => copy(key)}
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                  )
                })}
              </section>
            )
          })}
        </div>
      </div>
      <Status state={s}>{s.serial}</Status>
      {modal === 'font' && (
        <FieldDialog
          title="字体缩放"
          initial={value('字体缩放') === '—' ? '1.0' : value('字体缩放')}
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
