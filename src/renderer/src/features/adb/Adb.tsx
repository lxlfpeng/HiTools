import { lazy, Suspense, useEffect, useState, useRef } from 'react'
import { ScreenShare, Settings, Smartphone, Wifi, Unplug, QrCode } from 'lucide-react'
import type { Device, PackageResult } from '../../../../shared/adb'
import { useApp } from '../../store'
import { WirelessPairDialog } from './WirelessPairDialog'
import { FlatDialog } from '../../components/FlatDialog'
import { CaptureHistory, HistoryButton, useCaptureHistory } from './CaptureHistory'
import { bridge, reason } from './common'
import { Overview, AdbCliButton, type OverviewControls } from './Overview'
import { Files } from './Files'
import { PerfHistory } from './PerfDialogs'
import { Applications } from './Applications'
import { PackageReports, Target, type ProcessLink } from './deviceContext'
import { AdbSettings } from './AdbSettings'
import { Processes } from './Processes'
import { Performance } from './Performance'
import { Layout } from './Screen'
import { Shell } from './Streams'
import { Logs } from './Logs'
import { LogLibrary, useLogLibrary } from './useLogLibrary'
import './streams.scss'
import './adb.scss'

const Embedded = lazy(() => import('./screencast/Screencast').then((m) => ({ default: m.Embedded })))
const pages = {
  概览: Overview,
  文件: Files,
  应用: Applications,
  进程: Processes,
  性能: Performance,
  终端: Shell,
  布局: Layout,
  投屏: null,
  日志: Logs
}
type Page = keyof typeof pages
type BatchReport = PackageResult & { serial: string; user: string; sessionId?: number }
const labels: Record<string, string> = {
  offline: '离线',
  unauthorized: '未授权',
  authorizing: '等待授权',
  'no permissions': '无权限'
}
function state(d: Device) {
  return labels[d.state] || d.state
}

export default function Adb() {
  const visible = useApp((s) => s.routes[s.cursor] === 'adb')
  const logs = useLogLibrary()
  const [offlineLogs, showOfflineLogs] = useState(false)
  const [perfHistory, showPerfHistory] = useState(false)
  const historyRequested = useApp((s) => s.historyTarget === 'adb')
  useEffect(() => {
    if (!historyRequested) return
    useApp.setState({ historyTarget: undefined })
    showPerfHistory(true)
  }, [historyRequested])
  const [managing, setManaging] = useState(false)
  const [selectedTab, setTab] = useState<Page>('概览')
  const [embeddedId, bindEmbedded] = useState<number>()
  const [devices, setDevices] = useState<Device[]>([])
  const [serial, select] = useState('')
  const [path, setPath] = useState('')
  const [failure, fail] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, show] = useState<'connect' | 'pair' | 'settings' | null>(null)
  const [address, setAddress] = useState('')
  const [revision, refresh] = useState(0)
  const generation = useRef(0)
  const device = devices.find((d) => d.serial === serial)
  const online = device?.state === 'device'
  const [perfActive, markPerf] = useState<Record<number, string>>({})
  useEffect(
    () =>
      bridge.onPerf((_, session, state) => {
        const badge = state.recording ? (state.paused ? '性能录制已暂停' : '性能录制中') : ''
        markPerf((prev) => ((prev[session] || '') === badge ? prev : { ...prev, [session]: badge }))
      }),
    []
  )
  const perfBadge = device?.sessionId && perfActive[device.sessionId]
  // A new transport needs a fresh selection before it can take over the embedded player.
  const tab = selectedTab === '投屏' && (!online || device.sessionId !== embeddedId) ? '概览' : selectedTab
  useEffect(() => {
    if (tab !== selectedTab) setTab(tab)
  }, [tab, selectedTab])
  const library = useCaptureHistory()
  // Pending IPC calls outlive Panels on disconnect. Keep results tied to their original device.
  const [reports, setReports] = useState<BatchReport[]>([])
  const [viewing, setViewing] = useState<BatchReport>()
  const currentReport = reports.find(
    (entry) => online && entry.serial === serial && entry.sessionId === device.sessionId
  )
  const report = viewing ?? currentReport ?? reports[0]
  function receiveReport(user: string, result: PackageResult) {
    setReports((old) => [...old, { ...result, serial, user, sessionId: device?.sessionId }])
  }
  function dismissReport() {
    setViewing(undefined)
    setReports((old) => old.filter((entry) => entry !== report))
  }
  const previous = useRef<Device | undefined>(undefined)
  useEffect(() => {
    const old = previous.current
    previous.current = device
    if (
      old?.state === 'device' &&
      device?.state === 'device' &&
      old.serial === device.serial &&
      old.sessionId !== device.sessionId
    )
      setInfo('设备连接已变化，已重置当前会话。请确认设备后重新选择。')
  }, [device])
  useEffect(
    () =>
      bridge.onManager((event) => {
        setManaging(event.kind !== 'closed')
        if (event.kind === 'refresh') refresh((n) => n + 1)
        if (event.kind === 'select') {
          useApp.getState().go('adb')
          select(event.serial)
          setInfo('')
        }
      }),
    []
  )
  useEffect(() => {
    if ((!visible && !managing) || busy) return
    const token = ++generation.current
    let timer: number
    async function scan() {
      try {
        const data = await bridge.run('', 'devices')
        if (token !== generation.current) return
        setDevices(data.devices)
        setPath(data.path)
        select(
          (old) =>
            old || data.devices.find((d) => d.state === 'device')?.serial || data.devices[0]?.serial || ''
        )
        fail('')
      } catch (e) {
        if (token === generation.current) {
          fail(reason(e))
          setDevices([])
        }
      } finally {
        if (token === generation.current) timer = window.setTimeout(scan, 4000)
      }
    }
    void scan()
    return () => {
      generation.current++
      clearTimeout(timer)
    }
  }, [visible, managing, busy, revision])

  async function action(kind: 'connect' | 'disconnect' | 'openAdbCli' | 'rootMode', arg = '') {
    show(null)
    setBusy(true)
    setInfo('')
    try {
      const result = await bridge.run(serial, kind, arg)
      if (kind === 'rootMode' && result) setDevices([])
      if (kind === 'connect') select(arg)
      if (typeof result === 'string') setInfo(result)
    } catch (e) {
      setInfo(reason(e))
    } finally {
      setBusy(false)
    }
  }

  const hint =
    failure ||
    (!device
      ? serial
        ? '所选设备已断开'
        : '未连接设备'
      : device.state === 'unauthorized'
        ? '请在设备上允许 USB 调试'
        : '设备' + state(device))
  return (
    <div className="adb">
      <div className="adb-head">
        <select
          aria-label="选择设备"
          disabled={!devices.length || busy}
          value={device?.serial || ''}
          title={serial}
          onChange={(e) => {
            select(e.target.value)
            setInfo('')
          }}
        >
          {!device && <option value="">未连接设备</option>}
          {devices.map((d) => (
            <option key={d.serial} value={d.serial}>
              {d.model}
              {d.model !== d.serial ? ' · ' + d.serial : ''}
              {d.state !== 'device' ? ' (' + state(d) + ')' : ''}
            </option>
          ))}
        </select>
        <button
          title="设备连接"
          disabled={busy}
          onClick={() => bridge.run('', 'openManager').catch((e) => setInfo(reason(e)))}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path
              style={{ strokeWidth: 1.3 }}
              d="M1.75 2.5h6v6h-6z M1.75 11.5h6v6h-6z M11.25 11.5h6v6h-6z M14.25 1.25l4.25 4.25-4.25 4.25L10 5.5z"
            />
          </svg>
        </button>
        {device && /:\d+$|_adb-tls-connect\._tcp/.test(serial) && (
          <button title="断开无线设备" disabled={busy} onClick={() => action('disconnect')}>
            <Unplug size={16} />
          </button>
        )}
        <div role="tablist" aria-label="设备管理">
          {(Object.keys(pages) as Page[]).map((name) => (
            <button
              role="tab"
              aria-selected={tab === name}
              key={name}
              onClick={() => {
                if (name === '投屏') bindEmbedded(device?.sessionId)
                setTab(name)
              }}
            >
              {name}
              {name === '性能' && perfBadge && (
                <span aria-hidden="true" title={perfBadge} className="perf-dot" />
              )}
            </button>
          ))}
        </div>
        <button
          title="实时投屏"
          aria-label="实时投屏"
          disabled={!online || busy}
          onClick={() => {
            if (tab === '投屏') setTab('概览')
            bridge.run(serial, 'openCast', String(device?.sessionId)).catch((e) => setInfo(reason(e)))
          }}
        >
          <ScreenShare size={17} />
        </button>
        <button title="ADB 设置" disabled={busy} onClick={() => show('settings')}>
          <Settings size={17} />
        </button>
      </div>
      {info && (
        <div className="adb-info">
          {info}
          <button onClick={() => setInfo('')}>关闭</button>
        </div>
      )}
      {visible && report && !currentReport && !viewing && (
        <div className="adb-info">
          <span>
            之前的设备会话　{report.serial}　用户 {report.user}　{report.summary}
          </span>
          <button onClick={() => setViewing(report)}>查看结果</button>
        </div>
      )}
      {visible && report && (viewing || (currentReport && tab === '应用')) && (
        <FlatDialog title="批量操作结果" width={520} alert onCancel={dismissReport}>
          <p>
            设备 {report.serial}　Android 用户 {report.user}
          </p>
          <strong>{report.summary}</strong>
          <pre className="flat-description">
            {[...report.failures, ...report.completed.map((name) => '已完成　' + name)].join('\n')}
          </pre>
        </FlatDialog>
      )}
      {library.restoreWarning && (
        <div className="adb-info" role="alert">
          {library.restoreWarning}
          <button onClick={library.clearWarning}>关闭</button>
        </div>
      )}
      {perfHistory && visible && <PerfHistory close={() => showPerfHistory(false)} />}
      {visible && library.viewer && <CaptureHistory library={library} />}
      <LogLibrary.Provider value={logs}>
        {online ? (
          <PackageReports.Provider value={receiveReport}>
            <Panels
              key={JSON.stringify([path, serial, device.sessionId])}
              serial={serial}
              sessionId={device.sessionId}
              tab={tab}
              setTab={setTab}
              visible={visible}
              controls={{ busy, action, library }}
            />
          </PackageReports.Provider>
        ) : (
          <>
            <div className="adb-bar overview-tools">
              <AdbCliButton busy={busy} action={action} />
              <HistoryButton library={library} />
              <button onClick={() => showPerfHistory(true)}>性能历史</button>
              <button
                onClick={() => {
                  if (offlineLogs || logs.file) {
                    logs.reset()
                    showOfflineLogs(false)
                  } else {
                    showOfflineLogs(true)
                    setTab('日志')
                  }
                }}
              >
                {offlineLogs || logs.file ? '关闭离线日志' : '离线日志'}
              </button>
            </div>
            {offlineLogs || !!logs.file ? (
              <Target.Provider value={{ serial: '', active: visible }}>
                <Logs />
              </Target.Provider>
            ) : (
              <div className="adb-empty">
                <Smartphone size={42} />
                <h2>{busy ? '正在连接…' : hint}</h2>
                <p>
                  {failure
                    ? '请在 ADB 设置中检查来源并测试连接。'
                    : '开启 USB 调试并连接设备，或使用无线调试。'}
                </p>
                <div className="adb-bar">
                  <button onClick={() => show('pair')} disabled={busy}>
                    <QrCode size={15} />
                    无线配对
                  </button>
                  <button onClick={() => show('connect')} disabled={busy}>
                    <Wifi size={15} />
                    无线连接
                  </button>
                  <button onClick={() => show('settings')} disabled={busy}>
                    ADB 设置
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </LogLibrary.Provider>
      {dialog === 'settings' && (
        <AdbSettings
          path={path}
          devices={devices}
          failure={failure}
          onClose={() => show(null)}
          onSaved={(changed) => {
            show(null)
            if (changed) {
              setDevices([])
              select('')
              setPath('')
            }
            setInfo('ADB 设置已保存')
            refresh((n) => n + 1)
          }}
        />
      )}
      {dialog === 'pair' && (
        <WirelessPairDialog
          close={() => show(null)}
          initialHost={address.trim().replace(/:\d*$/, '')}
          done={({ host, serial }, message) => {
            show(null)
            setAddress(serial?.startsWith(host + ':') ? serial : host + ':')
            if (serial) select(serial)
            setInfo(message)
            refresh((n) => n + 1)
          }}
        />
      )}
      {dialog === 'connect' && (
        <FlatDialog
          title="无线连接"
          width={416}
          onCancel={() => show(null)}
          okLabel="连接"
          okDisabled={!address.trim()}
          onOk={() => action('connect', address.trim())}
        >
          <p className="adb-tip">
            请输入已配对设备在「无线调试」主页显示的 IP 地址和连接端口。首次使用请先通过「无线配对」完成配对。
          </p>
          <input
            className="rename-field"
            aria-label="IP 地址和端口"
            placeholder="192.168.1.10:端口"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </FlatDialog>
      )}
    </div>
  )
}

function Panels({
  serial,
  sessionId,
  tab,
  setTab,
  visible,
  controls
}: {
  serial: string
  sessionId?: number
  tab: Page
  setTab: (page: Page) => void
  visible: boolean
  controls: OverviewControls
}) {
  // This state belongs to the keyed device session. A fresh object represents each explicit jump.
  const [link, setLink] = useState<ProcessLink>()
  function navigate(target: ProcessLink) {
    setLink(target)
    setTab(target.page)
  }
  const [visited, setVisited] = useState<Page[]>([])
  useEffect(() => {
    setVisited((old) => (old.includes(tab) ? old : [...old, tab]))
  }, [tab])
  return (
    <div className="adb-content">
      {[...new Set([...visited, tab])].map((name) => {
        const View = name === '概览' ? null : pages[name]
        return (
          <div role="tabpanel" aria-label={name} key={name} hidden={name !== tab}>
            <Target.Provider
              value={{
                serial,
                sessionId,
                active: visible && tab === name,
                navigate,
                link: link?.page === name ? link : undefined
              }}
            >
              {name === '投屏' ? (
                sessionId !== undefined &&
                visible &&
                tab === name && (
                  <Suspense fallback={null}>
                    <Embedded serial={serial} sessionId={sessionId} />
                  </Suspense>
                )
              ) : View ? (
                <View />
              ) : (
                <Overview {...controls} />
              )}
            </Target.Provider>
          </div>
        )
      })}
    </div>
  )
}
