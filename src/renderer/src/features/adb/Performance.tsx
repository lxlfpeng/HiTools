import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Eraser, Pause, Play } from 'lucide-react'
import durationFormat from 'licia/durationFormat'
import PerformanceMonitor from 'luna-performance-monitor'
import 'luna-performance-monitor/css'
import type { ProcessRow, Sample } from '../../../../shared/adb'
import { bridge, reason, Target, useDevice, useAdbTheme, useRead, type ProcessLink } from './common'
import { rates } from './rates'
import './performance.scss'

type Reading = Sample & { usage: ReturnType<typeof rates> }
function usePerformance(serial: string, running: boolean, revision: number) {
  const [data, update] = useState<Reading>()
  const [error, fail] = useState('')
  useEffect(() => {
    if (!running) return
    let closed = false,
      timer: number,
      previous: Sample | undefined
    async function poll() {
      const start = performance.now()
      try {
        const next = await bridge.run(serial, 'sample')
        if (closed) return
        update({ ...next, usage: rates(next, previous) })
        previous = next
        fail('')
      } catch (e) {
        if (closed) return
        previous = undefined
        fail(reason(e))
      }
      // Maintain a one-second cadence without piling up slow ADB requests.
      if (!closed) timer = window.setTimeout(poll, Math.max(0, 1000 - (performance.now() - start)))
    }
    void poll()
    return () => {
      closed = true
      window.clearTimeout(timer)
    }
  }, [serial, running, revision])
  return { data, error }
}

function useForegroundLabel(serial: string, pkg: string, user?: string) {
  const [app, setApp] = useState<{ pkg: string; user: string; label: string }>()
  useEffect(() => {
    if (!pkg || !user) return
    let closed = false
    async function load(user: string) {
      const item = await bridge.run(serial, 'app', pkg, user)
      if (!closed && item?.label) setApp({ pkg, user, label: item.label })
    }
    void load(user).catch(() => {
      if (!closed) setApp(undefined)
    })
    return () => {
      closed = true
    }
  }, [serial, pkg, user])
  return app?.pkg === pkg && app.user === user ? app.label : pkg
}

type MonitorProps = {
  title: string
  value?: number
  unit?: string
  color: string
  theme: string
  running: boolean
  detail?: string
  small?: boolean
}

// Use Luna's instance API so hidden tabs and paused charts stop both polling and drawing.
function Monitor({ title, value, unit = '', color, theme, running, detail, small }: MonitorProps) {
  const root = useRef<HTMLDivElement>(null)
  const instance = useRef<PerformanceMonitor | null>(null)
  const latest = useRef(value)
  const valid = Number.isFinite(value)
  const reading = valid ? value + unit : '—'
  // Luna's automatic scale needs a positive maximum even on an idle display.
  const max = unit === '%' ? Math.max(100, value || 0) : !unit && !value ? 60 : 0
  useLayoutEffect(() => {
    const chart = new PerformanceMonitor(root.current!, {
      title,
      theme,
      color,
      data: () => latest.current ?? 0,
      unit,
      height: small ? 50 : 80,
      max,
      smooth: unit === '%'
    })
    instance.current = chart
    return () => {
      chart.destroy()
      instance.current = null
    }
  }, [small, unit])
  useLayoutEffect(() => {
    latest.current = value
    instance.current?.setOption({ title, theme, color, max })
  }, [value, title, theme, color, max])
  useLayoutEffect(() => {
    const chart = instance.current!
    if (running && valid) chart.start()
    return () => chart.stop()
  }, [running, valid, small, unit])
  return (
    <div
      className="performance-metric"
      data-reading={running && valid ? undefined : reading}
      title={detail}
      aria-label={title + ' ' + reading}
    >
      <div ref={root} />
    </div>
  )
}

const known = (value: number | undefined, unit: string) => (Number.isFinite(value) ? value + unit : '—')

function ProcessPerformance({ target, close }: { target: ProcessLink; close: () => void }) {
  const [paused, pause] = useState(false)
  const [revision, clear] = useState(0)
  const theme = useAdbTheme()
  const s = useRead('processes', 'top', 2000, paused)
  useEffect(() => {
    pause(false)
  }, [target])
  const { row, user } = target
  const rows = s.data?.user === user ? s.data.rows : []
  const selected = rows.find((item) => item.identity === row.identity)
  const group = row.pkg ? rows.filter((item) => item.pkg === row.pkg && item.uid === row.uid) : []
  const warning = s.error || (s.data && !selected ? '所选进程已退出或身份已变化' : '')
  function charts(label: string, items: ProcessRow[]) {
    const options = { theme, running: s.active && !paused && items.length > 0 }
    const cpu =
      items.length && items.every((item) => item.cpu != null)
        ? Number(items.reduce((sum, item) => sum + item.cpu!, 0).toFixed(1))
        : undefined
    const rss = items.length
      ? Number((items.reduce((sum, item) => sum + item.rss, 0) / 1048576).toFixed(2))
      : undefined
    return (
      <>
        <Monitor {...options} title={label + ' · CPU'} value={cpu} unit="%" color="#52c41a" />
        <Monitor
          {...options}
          title={label + ' · RSS'}
          value={rss}
          unit=" MiB"
          color="#9254de"
          detail={items.length > 1 ? '各进程驻留内存之和，共享内存可能重复计算' : '驻留内存'}
        />
      </>
    )
  }
  return (
    <div className="device-performance">
      <div className="device-toolbar">
        <button className="device-metrics" onClick={close}>
          返回整机监控
        </button>
        <i />
        <button title={paused ? '继续' : '暂停'} onClick={() => pause(!paused)}>
          {paused ? <Play /> : <Pause />}
        </button>
        <button title="清空曲线" onClick={() => clear((n) => n + 1)}>
          <Eraser />
        </button>
        {warning && (
          <span className="error" role="alert" title={warning}>
            {warning}
          </span>
        )}
      </div>
      <div className="performance-charts" key={revision}>
        {charts(row.name + ' · PID ' + row.pid, selected ? [selected] : [])}
        {row.pkg && charts(row.pkg + ' · 应用合计（' + group.length + ' 个进程）', group)}
      </div>
    </div>
  )
}

export function Performance() {
  const { link } = useContext(Target)
  const [target, setTarget] = useState(link)
  useLayoutEffect(() => {
    if (link) setTarget(link)
  }, [link])
  return target ? (
    <ProcessPerformance key={target.row.identity} target={target} close={() => setTarget(undefined)} />
  ) : (
    <DevicePerformance />
  )
}

function DevicePerformance() {
  const { serial, active } = useDevice()
  const [paused, pause] = useState(false)
  const [revision, clear] = useState(0)
  const theme = useAdbTheme()
  const dark = theme === 'dark'
  const { data, error } = usePerformance(serial, active && !paused, revision)
  const foreground = useForegroundLabel(serial, active ? data?.foreground || '' : '', data?.user)
  const options = { theme, running: active && !paused && !error }
  const memory =
    data && data.total > 0 && Number.isFinite(data.used)
      ? Math.round((data.used / data.total) * 100)
      : undefined
  const source =
    data?.flips !== undefined
      ? 'SurfaceFlinger 屏幕合成帧率'
      : data?.layerFrames !== undefined
        ? '前台应用图层帧率'
        : data?.frames !== undefined
          ? '前台应用渲染帧率估算'
          : '未获取到帧率'
  return (
    <div className="device-performance">
      <div className="device-toolbar">
        <span>
          已开机{' '}
          {data && Number.isFinite(data.uptime)
            ? durationFormat(Math.round(data.uptime * 1000), 'd:hh:mm:ss')
            : '—'}
        </span>
        <i />
        <button title={paused ? '继续' : '暂停'} onClick={() => pause(!paused)}>
          {paused ? <Play /> : <Pause />}
        </button>
        <button title="清空曲线" onClick={() => clear((n) => n + 1)}>
          <Eraser />
        </button>
        {error && (
          <span className="error" role="alert" title={error}>
            {error}
          </span>
        )}
        <span className="spacer" />
        <span className="battery-info">
          {data && Number.isFinite(data.voltage) ? data.voltage.toFixed(2) + 'V' : '—'}{' '}
          {known(data?.temperature, '°C')}
          <span>{known(data?.level, '%')}</span>
          <span className="battery">
            <span style={{ width: Math.max(0, Math.min(100, data?.level || 0)) + '%' }} />
          </span>
        </span>
      </div>
      <div className="performance-charts" key={revision}>
        <Monitor
          {...options}
          title={'CPU ' + known(data?.cpuTemperature, '°C')}
          value={data?.usage.cpu.cpu}
          unit="%"
          color={dark ? '#49aa19' : '#52c41a'}
        />
        <div className="performance-cores">
          {data?.cpu
            .filter((core) => core.id !== 'cpu')
            .map(({ id, mhz }) => (
              <Monitor
                {...options}
                key={id}
                title={id.toUpperCase() + ' ' + known(mhz, 'MHz')}
                value={data.usage.cpu[id]}
                unit="%"
                color={dark ? '#306317' : '#95de64'}
                small
              />
            ))}
        </div>
        <Monitor
          {...options}
          title={'内存 ' + known(memory, '%')}
          value={data && Math.round(data.used / 1024)}
          unit="MB"
          color={dark ? '#642ab5' : '#722ed1'}
        />
        <Monitor
          {...options}
          title={('FPS ' + foreground).trim()}
          value={data?.usage.fps}
          color={dark ? '#d87a16' : '#fa8c16'}
          detail={[source, data?.foreground].filter(Boolean).join(' · ')}
        />
      </div>
    </div>
  )
}
