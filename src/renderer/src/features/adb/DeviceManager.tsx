import { useEffect, useMemo, useState } from 'react'
import Grid from 'luna-data-grid/react'
import Split, { LunaSplitPaneItem as Pane } from 'luna-split-pane/react'
import ImageViewer from 'luna-image-viewer/react'
import { Power, RefreshCw, Trash2, Unplug, Wifi } from 'lucide-react'
import type { Device, DeviceInfo } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { bridge, Filter, matches, reason, useAdbTheme } from './common'
import 'luna-data-grid/css'
import 'luna-split-pane/css'
import 'luna-image-viewer/css'
import './adb.scss'
import './files.scss'
import './deviceManager.scss'

type Row = Device & Partial<DeviceInfo>
const connectionKey = (d: Device) => JSON.stringify([d.serial, d.sessionId])
const historyKey = 'adb.devices.wireless'
const weightKey = 'adb.devices.preview'
const remote = (id: string) => /:\d+$|_adb-tls-connect\._tcp/.test(id)
const labels: Record<string, string> = {
  device: '在线',
  offline: '离线',
  unauthorized: '未授权',
  authorizing: '等待授权',
  'no permissions': '无权限',
  recovery: '恢复模式',
  bootloader: '引导模式'
}
const columns = [
  { id: 'id', title: 'ID', weight: 21 },
  { id: 'hardware', title: '序列号', weight: 18 },
  { id: 'name', title: '名称', weight: 26 },
  { id: 'android', title: 'Android 版本', weight: 25 },
  { id: 'status', title: '状态', weight: 10 }
].map((col) => ({ ...col, sortable: true }))

function savedDevices(): Row[] {
  try {
    const data = JSON.parse(localStorage.getItem(historyKey) || '[]')
    return data
      .filter((d: Row) => typeof d.serial === 'string' && remote(d.serial))
      .map((d: Row) => ({ ...d, state: 'offline' }))
  } catch {
    return []
  }
}

function useDevices() {
  const [online, setOnline] = useState<Device[]>([])
  const [hidden, hide] = useState<string[]>([])
  const [history, save] = useState(savedDevices)
  const [info, setInfo] = useState(new Map<string, DeviceInfo>())
  const [error, fail] = useState('')
  const [scan, setScan] = useState<'loading' | 'manual' | 'refreshed' | 'idle'>('loading')
  const [revision, update] = useState(0)
  function refresh(mode: 'loading' | 'manual' = 'loading') {
    setScan(mode)
    update((n) => n + 1)
    bridge.run('', 'refreshManager').catch((e) => {
      fail(reason(e))
      setScan('idle')
    })
  }
  useEffect(() => {
    const off = bridge.onDevices(({ devices, error }) => {
      fail(error || '')
      setScan((previous) => (!error && previous === 'manual' ? 'refreshed' : 'idle'))
      setOnline((old) => (JSON.stringify(old) === JSON.stringify(devices) ? old : devices))
    })
    refresh()
    return off
  }, [])
  useEffect(() => {
    if (scan !== 'refreshed') return
    const timer = window.setTimeout(() => setScan('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [scan])
  useEffect(() => {
    let closed = false
    hide((old) => old.filter((id) => online.some((d) => d.serial === id && d.state === 'offline')))
    const connected = online.filter((d) => d.state === 'device')
    setInfo((prev) => new Map([...prev].filter(([id]) => connected.some((d) => connectionKey(d) === id))))
    for (const d of connected) {
      bridge
        .run(d.serial, 'deviceInfo')
        .then((detail) => {
          if (!closed) setInfo((prev) => new Map(prev).set(connectionKey(d), detail))
        })
        .catch(() => {
          /* Keep the transport's model when getprop isn't available. */
        })
    }
    return () => {
      closed = true
    }
  }, [online, revision])
  const live = useMemo(() => online.map((d) => ({ ...d, ...info.get(connectionKey(d)) })), [online, info])
  useEffect(() => {
    const wireless = live.filter((d) => remote(d.serial) && d.state === 'device')
    if (!wireless.length) return
    save((old) => {
      const records = wireless.map((d) => ({
        ...d,
        state: 'offline'
      }))
      return [
        ...records,
        ...old.filter(
          (h) => !records.some((d) => d.serial === h.serial || (d.hardware && h.hardware === d.hardware))
        )
      ]
    })
  }, [live])
  useEffect(() => localStorage.setItem(historyKey, JSON.stringify(history)), [history])
  const rows = useMemo(
    () => [
      ...live
        .filter((d) => !hidden.includes(d.serial))
        .map((d) => (d.state === 'device' ? d : { ...history.find((h) => h.serial === d.serial), ...d })),
      ...history.filter((h) => !live.some((d) => d.serial === h.serial))
    ],
    [live, history, hidden]
  )
  return {
    rows,
    loading: scan === 'loading' || scan === 'manual',
    refreshed: scan === 'refreshed',
    error,
    refresh,
    remove: (serial: string) => {
      hide((old) => [...old, serial])
      save((old) => old.filter((d) => d.serial !== serial))
    }
  }
}

function Preview({ device, revision }: { device?: Row; revision: number }) {
  const [image, setImage] = useState('')
  const [error, fail] = useState('')
  const id = device?.state === 'device' ? device.serial : ''
  useEffect(() => {
    if (!id) return
    let closed = false
    setImage('')
    fail('')
    bridge
      .run(id, 'screenshot')
      .then((result) => {
        if (!closed) setImage(result.image)
      })
      .catch((e) => {
        if (!closed) fail(reason(e))
      })
    return () => {
      closed = true
    }
  }, [id, revision])
  if (!id || !image)
    return (
      <div className="device-placeholder">
        {!device
          ? '未选择设备'
          : !id
            ? '设备' + (labels[device.state] || device.state)
            : error || '正在获取截图…'}
      </div>
    )
  return <ImageViewer image={image} />
}

function Pair({
  initial,
  close,
  done
}: {
  initial: string
  close: () => void
  done: (host: string, response: string) => void
}) {
  const [host, setHost] = useState(initial)
  const [port, setPort] = useState('')
  const [code, setCode] = useState('')
  const [busy, pending] = useState(false)
  const [error, fail] = useState('')
  const ready = host.trim() && port && code.length === 6 && !busy
  async function pair() {
    if (!ready) return
    pending(true)
    fail('')
    try {
      const reply = await bridge.run('', 'connect', host.trim() + ':' + port, code)
      done(host.trim(), reply)
    } catch (e) {
      fail(reason(e))
      setCode('')
    } finally {
      pending(false)
    }
  }
  return (
    <FlatDialog
      title="配对设备"
      width={400}
      onCancel={() => {
        if (!busy) close()
      }}
    >
      <form
        className="manager-pair"
        onSubmit={(e) => {
          e.preventDefault()
          void pair()
        }}
      >
        <div className="pair-address">
          <label>
            IP 地址
            <input aria-label="配对 IP 地址" value={host} onChange={(e) => setHost(e.target.value)} />
          </label>
          <label>
            配对端口
            <input
              aria-label="配对端口"
              value={port}
              inputMode="numeric"
              maxLength={5}
              onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
            />
          </label>
        </div>
        <label>
          配对码
          <input
            aria-label="配对码"
            autoComplete="off"
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        <p className={error ? 'error' : 'adb-tip'}>
          {error || '请输入设备无线调试配对弹窗中的端口和六位配对码。'}
        </p>
        <button type="submit" disabled={!ready}>
          {busy ? '正在配对…' : '配对'}
        </button>
      </form>
    </FlatDialog>
  )
}

export function DeviceManager() {
  const theme = useAdbTheme()
  const { rows, loading, refreshed, refresh, remove, error } = useDevices()
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [pair, show] = useState(false)
  const [query, filter] = useState('')
  const [selected, select] = useState('')
  const [busy, pending] = useState(false)
  const [notice, tell] = useState('')
  const [revision, recapture] = useState(0)
  const [weight] = useState(() => Math.min(80, Math.max(20, Number(localStorage.getItem(weightKey)) || 40)))
  const list = useMemo(
    () =>
      rows
        .map((d) => ({
          key: 'device-' + d.serial,
          id: d.serial,
          hardware: d.hardware || '—',
          name: d.name || (d.model === d.serial ? '—' : d.model),
          android: d.version ? 'Android ' + d.version + (d.sdk ? ' (API ' + d.sdk + ')' : '') : '—',
          status: labels[d.state] || d.state
        }))
        .filter((item) =>
          matches([item.id, item.hardware, item.name, item.android, item.status].join(' '), query)
        ),
    [rows, query]
  )
  const device = list.some((item) => item.id === selected)
    ? rows.find((d) => d.serial === selected)
    : undefined
  const online = device?.state === 'device'
  const wireless = remote(selected)
  const canEnable =
    online &&
    !wireless &&
    !selected.startsWith('emulator-') &&
    !rows.some(
      (d) => d.state === 'device' && remote(d.serial) && d.hardware && d.hardware === device?.hardware
    )
  const saved = !!device && wireless && device.state === 'offline'
  const status = busy ? '正在执行…' : [notice, error].filter(Boolean).join(' · ')
  function choose(id: string) {
    select(id)
    tell('')
    const d = rows.find((item) => item.serial === id)
    const address = id.match(/^(.+):(\d+)$/)
    if (d?.state === 'offline' && address) {
      setHost(address[1])
      setPort(address[2])
    }
  }
  async function run(
    action: 'connect' | 'disconnect' | 'wirelessMode' | 'selectDevice' | 'restartAdb',
    id = selected
  ) {
    if (busy) return
    pending(true)
    tell('')
    try {
      const result = await bridge.run(
        action === 'connect' || action === 'restartAdb' ? '' : id,
        action,
        action === 'connect' ? host.trim() + ':' + (port || '5555') : ''
      )
      if (action === 'selectDevice' || (action === 'restartAdb' && !result)) return
      if (action === 'wirelessMode' && result) {
        setHost(result.split(':')[0])
        setPort('5555')
        tell('已连接 ' + result)
      } else tell(result || '')
      refresh()
    } catch (e) {
      tell(reason(e))
    } finally {
      pending(false)
    }
  }
  return (
    <div className="shell manager-shell" data-theme={theme}>
      <div className="adb">
        <div className="device-panel manager">
          <div className="device-toolbar">
            <form
              className="manager-connect"
              onSubmit={(e) => {
                e.preventDefault()
                if (host.trim()) void run('connect')
              }}
            >
              <input
                aria-label="IP 地址"
                placeholder="IP 地址"
                value={host}
                onChange={(e) => setHost(e.target.value)}
              />
              <input
                aria-label="端口"
                placeholder="端口"
                title="默认端口 5555"
                inputMode="numeric"
                maxLength={5}
                value={port}
                onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))}
              />
              <button className="manager-text" type="submit" disabled={busy || !host.trim()}>
                连接
              </button>
            </form>
            <i />
            <button className="manager-text" type="button" disabled={busy} onClick={() => show(true)}>
              配对
            </button>
            <i />
            <button
              className="manager-text"
              type="button"
              title="重启 ADB 服务"
              disabled={busy}
              onClick={() => run('restartAdb')}
            >
              <Power aria-hidden="true" />
              重启 ADB
            </button>
            <span className="spacer" />
            <button
              type="button"
              title="无线模式"
              disabled={busy || !canEnable}
              onClick={() => run('wirelessMode')}
            >
              <Wifi />
            </button>
            <button
              type="button"
              title="断开连接"
              disabled={busy || !online || !wireless}
              onClick={() => run('disconnect')}
            >
              <Unplug />
            </button>
            <button
              type="button"
              title="删除离线记录"
              disabled={!saved || busy}
              onClick={() => {
                remove(selected)
                choose('')
              }}
            >
              <Trash2 />
            </button>
            <i />
            <Filter value={query} set={filter} />
            <button
              type="button"
              title="刷新"
              disabled={busy || loading}
              onClick={() => {
                tell('')
                refresh('manual')
                recapture((n) => n + 1)
              }}
            >
              <RefreshCw />
            </button>
          </div>
          <div className="device-panes">
            <Split
              direction="vertical"
              onResize={([a, b]) => localStorage.setItem(weightKey, String((100 * b) / (a + b)))}
            >
              <Pane minSize={180} weight={100 - weight} className="device-list">
                <Grid
                  theme={theme}
                  columns={columns}
                  uniqueId="key"
                  data={list}
                  selectable
                  onSelect={(node) => choose(String((Array.isArray(node) ? node[0] : node).data.id))}
                  onDeselect={() => select('')}
                  onDoubleClick={(_, node) => {
                    const id = String((Array.isArray(node) ? node[0] : node).data.id)
                    if (rows.some((d) => d.serial === id && d.state === 'device'))
                      void run('selectDevice', id)
                  }}
                  onCreate={(grid) => {
                    grid.fit()
                    const observer = new ResizeObserver(() => grid.fit())
                    observer.observe(grid.container.parentElement!)
                    grid.on('destroy', () => observer.disconnect())
                  }}
                />
                {!list.length && (
                  <div className="device-placeholder">
                    {loading ? '正在读取设备…' : query ? '没有匹配的设备' : '未连接设备'}
                  </div>
                )}
              </Pane>
              <Pane minSize={180} weight={weight} className="manager-preview">
                <Preview
                  key={device ? connectionKey(device) + device.state : ''}
                  device={device}
                  revision={revision}
                />
              </Pane>
            </Split>
          </div>
          <div className="manager-status" role="status">
            {status || (refreshed ? '已刷新' : '单击预览屏幕，双击在线设备切换到主窗口')}
          </div>
          {pair && (
            <Pair
              initial={host}
              close={() => show(false)}
              done={(ip) => {
                setHost(ip)
                setPort('')
                show(false)
                tell('配对成功，请使用无线调试页的连接端口连接')
                refresh()
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
