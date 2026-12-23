import { memo, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Eraser, Pause, Play, History, SlidersHorizontal, ChevronDown, Circle, Square } from 'lucide-react'
import durationFormat from 'licia/durationFormat'
import PerformanceMonitor from 'luna-performance-monitor'
import 'luna-performance-monitor/css'
import {
  defaults,
  duration,
  nameOf,
  readingAt,
  type PerfView,
  type PerfOptions
} from '../../../../shared/performance'
import { PerfCards, Indicators, Stats } from './PerfCards'
import { PerfPicker, PerfSettings, PerfHistory } from './PerfDialogs'
import { bridge, reason, Target, useAdbTheme } from './common'
import './performance.scss'

function useForegroundLabel(serial: string, pkg: string, user?: string) {
  const [app, setApp] = useState<{ pkg: string; user: string; label: string }>()
  useEffect(() => {
    if (!pkg || !user) return
    let closed = false
    async function load(user: string) {
      const item = await bridge.run(serial, 'app', pkg, user)
      if (!closed && item?.label) setApp({ pkg, user, label: item.label })
    }
    // Avoid querying a transient foreground package when switching targets or tabs.
    const timer = window.setTimeout(() => {
      void load(user).catch(() => {
        if (!closed) setApp(undefined)
      })
    }, 150)
    return () => {
      window.clearTimeout(timer)
      closed = true
    }
  }, [serial, pkg, user])
  return app?.pkg === pkg && app.user === user ? app.label : pkg
}

type MonitorProps = {
  sample?: number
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
function Monitor({ sample, title, value, unit = '', color, theme, running, detail, small }: MonitorProps) {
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
    if (!running || !valid) return
    // Luna resets its canvas asynchronously after a resize. Let it paint the new size
    // before stopping its per-frame loop until the next device sample.
    const rootNode = root.current!
    let width = rootNode.clientWidth
    let stop: number
    function paint() {
      chart.stop()
      chart.start()
      stop = window.setTimeout(() => chart.stop(), 80)
    }
    paint()
    const observer = new ResizeObserver(() => {
      if (width === rootNode.clientWidth) return
      width = rootNode.clientWidth
      clearTimeout(stop)
      stop = window.setTimeout(paint, 100)
    })
    observer.observe(rootNode)
    return () => {
      observer.disconnect()
      clearTimeout(stop)
      chart.stop()
    }
  }, [sample, running, valid, small, unit, theme])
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

function Whole({ view }: { view: PerfView }) {
  const { active, serial } = useContext(Target)
  const theme = useAdbTheme()
  const dark = theme === 'dark'
  const point = view.points.at(-1)
  const values = point?.values ?? {}
  const foreground = useForegroundLabel(serial, active ? point?.pkg || '' : '', point?.user)
  const options = { theme, sample: point?.time, running: active && !view.paused && !point?.note }
  const has = (group: (typeof view.options.groups)[number]) => view.options.groups.includes(group)
  return (
    <>
      <div className="perf-whole">
        {has('cpu') && (
          <section className="perf-card">
            <Monitor
              {...options}
              title={'CPU ' + known(readingAt(view, 'cpuTemp'), '°C')}
              value={values.cpu}
              unit="%"
              color={dark ? '#49aa19' : '#52c41a'}
            />
            <Stats stats={view.stats} id="cpu" />
          </section>
        )}
        {has('cpu') && !!point?.cores?.length && (
          <section className="perf-card performance-cores">
            {point.cores.map(({ id, mhz, load }) => (
              <Monitor
                {...options}
                key={id}
                title={id.toUpperCase() + ' ' + known(mhz, 'MHz')}
                value={load}
                unit="%"
                color={dark ? '#306317' : '#95de64'}
                small
              />
            ))}
          </section>
        )}
        {has('memory') && (
          <section className="perf-card">
            <Monitor
              {...options}
              title={'内存 ' + known(values.percent, '%')}
              value={values.memory}
              unit="MB"
              color={dark ? '#642ab5' : '#722ed1'}
            />
            <Stats stats={view.stats} id="memory" />
          </section>
        )}
        {has('frames') && (
          <section className="perf-card">
            <Monitor
              {...options}
              title={('FPS ' + foreground).trim()}
              value={values.fps}
              color={dark ? '#d87a16' : '#fa8c16'}
              detail={point?.source || '未获取到帧率'}
            />
            <Stats stats={view.stats} id="fps" />
          </section>
        )}
      </div>
      {(has('network') || has('battery')) && <PerfCards view={view} />}
    </>
  )
}

const Charts = memo(function Charts({ view }: { view: PerfView }) {
  return (
    <>
      <Indicators view={view} />
      {view.options.mode === 'device' ? <Whole view={view} /> : <PerfCards view={view} />}
    </>
  )
})

export function Performance() {
  const { serial, active, sessionId, link } = useContext(Target)
  const [view, update] = useState<PerfView>({
    paused: false,
    points: [],
    count: 0,
    options: defaults,
    stats: {}
  })
  const [error, fail] = useState('')
  const [modal, show] = useState<'picker' | 'settings' | 'history'>()
  const [report, open] = useState<string>()
  const [revision, reset] = useState(0)
  const [busy, wait] = useState(false)
  const [now, time] = useState(Date.now())
  const opened = useRef<typeof link>(undefined)
  const { options, recording, paused } = view
  const last = view.points.at(-1)
  const whole = options.mode === 'device'
  const request = (op: string, o?: PerfOptions) =>
    bridge.run(serial, 'perfControl', op, o ? JSON.stringify(o) : '', String(sessionId))
  useEffect(() => {
    if (!active) {
      show(undefined)
      return
    }
    let closed = false
    const jump = link && link !== opened.current
    opened.current = link
    const next: PerfOptions | undefined = jump
      ? {
          ...options,
          mode: 'app',
          user: link.user,
          pkg: link.pkg || link.row?.pkg,
          label: undefined,
          process: link.row
        }
      : undefined
    const off = bridge.onPerf((id, s, v) => {
      if (id === serial && s === sessionId) update(v)
    })
    request('watch', next)
      .then((v) => {
        if (!closed) {
          update(v)
          fail(jump && v.recording ? '正在录制，停止后再切换监控对象' : '')
        }
      })
      .catch((e) => {
        if (!closed) fail(reason(e))
      })
    return () => {
      closed = true
      off()
      void request('hide').catch(() => {})
    }
  }, [serial, sessionId, active, link])
  useEffect(() => {
    if (!recording || !active) return
    time(Date.now())
    const timer = setInterval(() => time(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [recording?.id, active])
  async function action(op: string, next?: PerfOptions) {
    if (busy) return
    wait(true)
    fail('')
    // Freeze Luna in the click frame, before the main process acknowledges the pause.
    if (op === 'pause') update((old) => ({ ...old, paused: true }))
    try {
      const result = await request(op, next)
      update(result)
      if (op === 'stop' && recording) {
        open(recording.id)
        show('history')
      }
      if (['configure', 'record', 'clear'].includes(op)) reset((n) => n + 1)
    } catch (e) {
      if (op === 'pause') update((old) => ({ ...old, paused: false }))
      fail(reason(e))
    } finally {
      wait(false)
    }
  }
  const close = () => show(undefined)
  const configure = (next: PerfOptions) => {
    close()
    void action('configure', next)
  }
  const message = error || view.error || last?.note
  const locked = busy || !!recording
  const voltage = readingAt(view, 'voltage')
  const level = readingAt(view, 'level')
  return (
    <div className="device-performance">
      <div className="device-toolbar perf-toolbar">
        <button
          aria-label="选择监控对象"
          title="选择监控对象"
          className="perf-target"
          disabled={locked}
          onClick={() => show('picker')}
        >
          <span>{nameOf(options)}</span>
          <ChevronDown />
        </button>
        <select
          aria-label="采样间隔"
          title="采样间隔"
          value={options.interval}
          disabled={locked}
          onChange={(e) => configure({ ...options, interval: +e.target.value })}
        >
          {[1, 2, 5].map((n) => (
            <option key={n} value={n}>
              {n} 秒
            </option>
          ))}
        </select>
        <button title="指标设置" disabled={locked} onClick={() => show('settings')}>
          <SlidersHorizontal />
          指标设置
        </button>
        <i />
        <button
          title={paused ? '继续' : '暂停'}
          disabled={busy}
          onClick={() => action(paused ? 'resume' : 'pause')}
        >
          {paused ? <Play /> : <Pause />}
        </button>
        <button title="清空曲线" disabled={locked} onClick={() => action('clear')}>
          <Eraser />
        </button>
        <span className="spacer" />
        {!whole && !recording && (
          <button
            className="perf-return"
            disabled={busy}
            onClick={() => configure({ ...defaults, interval: options.interval })}
          >
            返回整机监控
          </button>
        )}
        <button
          className={'perf-record' + (recording ? ' live' : '')}
          disabled={busy}
          onClick={() => action(recording ? 'stop' : 'record')}
        >
          {recording ? <Square /> : <Circle />}
          {recording ? '停止录制' : '开始录制'}
        </button>
        <button
          title="历史记录"
          onClick={() => {
            open(undefined)
            show('history')
          }}
        >
          <History />
          历史记录
        </button>
      </div>
      <div className="device-toolbar perf-info">
        <span className={recording ? 'perf-live' : ''}>
          {recording
            ? (paused ? '录制暂停' : '录制中') + ' ' + duration(now - recording.start)
            : paused
              ? '已暂停'
              : '实时监控'}
        </span>
        <span>{view.count} 个采样点</span>
        {message ? (
          <span role="alert" className="error" title={message}>
            {message}
          </span>
        ) : whole ? (
          <span>
            {Number.isFinite(last?.uptime)
              ? '已开机 ' + durationFormat(Math.round(last!.uptime! * 1000), 'd:hh:mm:ss')
              : ''}
          </span>
        ) : (
          <span>
            {options.mode === 'follow' ? '前台 · ' : ''}
            {last?.pkg || options.pkg}
          </span>
        )}
        <span className="spacer" />
        {whole && options.groups.includes('battery') && (
          <span className="battery-info">
            {voltage != null ? voltage.toFixed(2) + 'V' : '—'} {known(readingAt(view, 'temperature'), '°C')}{' '}
            <span>{known(level, '%')}</span>
            <span className="battery">
              <span style={{ width: (level || 0) + '%' }} />
            </span>
          </span>
        )}
      </div>
      <div className="performance-charts" key={revision + '-' + options.mode + '-' + options.pkg}>
        <Charts view={view} />
      </div>
      {active && modal === 'picker' && (
        <PerfPicker serial={serial} options={options} set={configure} close={close} />
      )}
      {active && modal === 'settings' && <PerfSettings options={options} set={configure} close={close} />}
      {active && modal === 'history' && <PerfHistory initial={report} close={close} />}
    </div>
  )
}
