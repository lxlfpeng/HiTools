import { useEffect, useState, useRef } from 'react'
import { RefreshCw, Settings, Smartphone, Wifi, Unplug } from 'lucide-react'
import type { Device } from '../../../../shared/adb'
import { useApp } from '../../store'
import { FlatDialog } from '../../components/FlatDialog'
import { Target, bridge, reason } from './common'
import { Overview } from './Overview'
import { Files } from './Files'
import { Applications, Processes } from './Applications'
import { Performance } from './Performance'
import { Screen, Layout } from './Screen'
import { Shell, Logs } from './Streams'
import './adb.scss'

const pages = {
  概览: Overview,
  文件: Files,
  应用: Applications,
  进程: Processes,
  性能: Performance,
  终端: Shell,
  布局: Layout,
  截屏: Screen,
  日志: Logs
}
type Page = keyof typeof pages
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
  const [tab, setTab] = useState<Page>('概览')
  const [devices, setDevices] = useState<Device[]>([])
  const [serial, select] = useState('')
  const [path, setPath] = useState('')
  const [failure, fail] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, show] = useState<'connect' | 'settings' | null>(null)
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [revision, refresh] = useState(0)
  const generation = useRef(0)
  const device = devices.find((d) => d.serial === serial)
  const online = device?.state === 'device'
  useEffect(() => {
    if (!visible || busy) return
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
  }, [visible, busy, revision])

  async function action(kind: 'choose' | 'connect' | 'disconnect', arg = '') {
    show(null)
    setBusy(true)
    setInfo('')
    try {
      const result = await bridge.run(serial, kind, arg, kind === 'connect' ? code.trim() : '')
      if (kind === 'choose' && result) {
        setDevices([])
        select('')
      }
      if (kind === 'connect' && !code.trim()) select(arg)
      if (typeof result === 'string') setInfo(result)
    } catch (e) {
      setInfo(reason(e))
    } finally {
      setBusy(false)
      setCode('')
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
          title="刷新设备"
          disabled={busy}
          onClick={() => {
            setInfo('')
            refresh((n) => n + 1)
          }}
        >
          <RefreshCw size={16} />
        </button>
        <button title="无线连接或配对" disabled={busy} onClick={() => show('connect')}>
          <Wifi size={17} />
        </button>
        {device && /:\d+$|_adb-tls-connect\._tcp/.test(serial) && (
          <button title="断开无线设备" disabled={busy} onClick={() => action('disconnect')}>
            <Unplug size={16} />
          </button>
        )}
        <div role="tablist" aria-label="ADB 管理">
          {(Object.keys(pages) as Page[]).map((name) => (
            <button role="tab" aria-selected={tab === name} key={name} onClick={() => setTab(name)}>
              {name}
            </button>
          ))}
        </div>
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
      {online ? (
        <Panels key={path + '|' + serial} serial={serial} tab={tab} visible={visible} />
      ) : (
        <div className="adb-empty">
          <Smartphone size={42} />
          <h2>{busy ? '正在连接…' : hint}</h2>
          <p>
            {failure
              ? '从 Android SDK 的 platform-tools 目录选择 adb。'
              : '开启 USB 调试并连接设备，或使用无线调试。'}
          </p>
          <div className="adb-bar">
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
      {dialog === 'settings' && (
        <FlatDialog title="ADB 设置" width={470} onCancel={() => show(null)}>
          <p>当前 ADB 路径</p>
          <p className="flat-description adb-tip">{path || '未找到可用程序'}</p>
          <div className="adb-bar">
            <button onClick={() => action('choose', 'auto')}>自动查找</button>
            <button onClick={() => action('choose')}>选择本机 ADB…</button>
          </div>
        </FlatDialog>
      )}
      {dialog === 'connect' && (
        <FlatDialog
          title="无线调试"
          width={416}
          onCancel={() => {
            show(null)
            setCode('')
          }}
          onOk={() => action('connect', address.trim())}
        >
          <p className="adb-tip">
            填写设备无线调试页的 IP
            地址和端口。首次配对时，请使用配对弹窗的端口和六位配对码。配对后再用连接端口连接。
          </p>
          <input
            className="rename-field"
            aria-label="IP 地址和端口"
            placeholder="192.168.1.10:端口"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
          <input
            className="rename-field"
            aria-label="配对码"
            type="password"
            placeholder="配对码（已配对请留空）"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </FlatDialog>
      )}
    </div>
  )
}

function Panels({ serial, tab, visible }: { serial: string; tab: Page; visible: boolean }) {
  const [visited, setVisited] = useState<Page[]>([])
  useEffect(() => {
    setVisited((old) => (old.includes(tab) ? old : [...old, tab]))
  }, [tab])
  return (
    <div className="adb-content">
      {[...new Set([...visited, tab])].map((name) => {
        const View = pages[name]
        return (
          <div role="tabpanel" aria-label={name} key={name} hidden={name !== tab}>
            <Target.Provider value={{ serial, active: visible && tab === name }}>
              <View />
            </Target.Provider>
          </div>
        )
      })}
    </div>
  )
}
