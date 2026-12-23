import { useState } from 'react'
import {
  fmt,
  readingAt,
  trendPath,
  measurements,
  type Point,
  type Metric,
  type PerfView,
  type Summary
} from '../../../../shared/performance'
import { Activity, ArrowDown, ArrowUp, Clock3 } from 'lucide-react'

const colors = ['#3487e8', '#1ba88c', '#9b71df', '#e99439', '#dd6472']
function unit(key: Metric) {
  return measurements[key][1]
}
function read(key: Metric, value?: number) {
  return value == null ? '—' : fmt(value) + (unit(key) === '%' ? '' : ' ') + unit(key)
}
export function Stats({ stats, id }: { stats: Summary; id: Metric }) {
  const s = stats[id]
  return (
    <div className="perf-stats">
      <span>
        平均 <b>{fmt(s?.avg)}</b>
      </span>
      <span>
        最低 <b>{fmt(s?.min)}</b>
      </span>
      <span>
        峰值 <b>{fmt(s?.max)}</b>
      </span>
    </div>
  )
}
export function PerfCards({ view, history = false }: { view: PerfView; history?: boolean }) {
  const { stats, points, options } = view
  const [hover, setHover] = useState<number>()
  const last = points.at(-1)
  const index = hover == null ? points.length - 1 : Math.round(hover * (points.length - 1))
  const point = points[index]
  const stamp = (p?: Point) => (p ? new Date(p.time).toTimeString().slice(0, 8) : '—')
  const pkg = last?.pkg || options.pkg || ''
  const pid = options.process
  const whole = options.mode === 'device'
  const has = (id: Metric) => !!stats[id]
  const current = (k: Metric) => readingAt(view, k, index)
  function card(
    title: string,
    key: Metric,
    color: number,
    details: Metric[] = [],
    note?: string,
    axisLabel?: string
  ) {
    const ids = [key, ...details]
    const max = Math.max(0.01, ...ids.map((id) => stats[id]?.max ?? 0), key === 'cpu' ? 100 : 0)
    const label = axisLabel
      ? axisLabel +
        ' · ' +
        (key === 'cpu' || key === 'pidCpu' ? 'CPU' : 'RSS') +
        ' ' +
        read(key, current(key))
      : undefined
    return (
      <section className="perf-card" aria-label={label} title={note}>
        <header>
          <span>{title}</span>
          <strong style={{ color: colors[color] }}>{read(key, current(key))}</strong>
        </header>
        <svg
          viewBox="0 0 500 72"
          preserveAspectRatio="none"
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect()
            setHover(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)))
          }}
          onMouseLeave={() => setHover(undefined)}
        >
          {[5, 36, 67].map((y) => (
            <path key={y} stroke="var(--line)" opacity=".45" d={'M0 ' + y + 'H500'} />
          ))}
          {ids.map((k, i) => (
            <path
              key={k}
              fill="none"
              stroke={colors[(color + i) % colors.length]}
              strokeLinecap="round"
              strokeWidth="1.7"
              vectorEffect="non-scaling-stroke"
              d={trendPath(points, k, max)}
            />
          ))}
          {hover != null && (
            <path stroke="currentColor" d={'M' + hover * 500 + ' 0v72'} strokeDasharray="3 2" />
          )}
          {ids.map((id, i) => {
            const val = current(id)
            if (val == null || points.length < 2) return null
            return (
              <circle
                key={id}
                fill={colors[(color + i) % colors.length]}
                r="3"
                cx={(index * 500) / (points.length - 1)}
                cy={67 - (val / max) * 62}
              />
            )
          })}
        </svg>
        <div className="perf-axis">
          <span>{stamp(points[0])}</span>
          <span>{hover != null ? stamp(point) : ''}</span>
          <span>{stamp(last)}</span>
        </div>
        {details.length > 0 && (
          <div className="perf-legends">
            {ids.map((k, i) => (
              <span key={k}>
                <i style={{ background: colors[(color + i) % colors.length] }} />
                {measurements[k][0]} <b>{fmt(current(k))}</b>
              </span>
            ))}
          </div>
        )}
        <Stats stats={stats} id={key} />
        {note && <small>{note}</small>}
      </section>
    )
  }
  const appTitle =
    history && options.mode === 'follow' && points.some((p) => p.pkg !== pkg)
      ? '跟随前台 · 多个应用'
      : pkg + ' · 应用合计（' + (last?.processes ?? 0) + ' 个进程）'
  const pidTitle = pid ? pid.name + ' · PID ' + pid.pid : '等待识别前台应用'
  const show = (group: (typeof options.groups)[number]) =>
    options.groups.includes(group) && (!whole || history || group === 'network' || group === 'battery')
  const sum = (key: Metric) => fmt(stats[key]?.sum)
  const totalFrames = stats.frames?.sum
  return (
    <>
      {(!whole || history) && (
        <div className="perf-scope">
          <Activity size={14} />
          <span>{whole ? '整机监控' : pkg ? appTitle : pidTitle}</span>
          <span className="spacer" />
          {point && (
            <>
              <Clock3 size={13} />
              {stamp(point)}
            </>
          )}
        </div>
      )}
      <div className="perf-cards">
        {pid && show('cpu') && card('进程 CPU', 'pidCpu', 0, [], pidTitle, pidTitle)}
        {pid && show('memory') && card('进程 RSS', 'pidRss', 2, [], pidTitle, pidTitle)}
        {show('cpu') &&
          card(
            whole ? 'CPU' : '应用 CPU',
            'cpu',
            0,
            [],
            whole ? undefined : '各进程合计，多核可超过 100%',
            appTitle
          )}
        {show('memory') &&
          (whole
            ? card('已用内存', 'memory', 2)
            : card('驻留内存 RSS', 'rss', 2, [], '多进程合计可能重复计算共享内存', appTitle))}
        {show('frames') &&
          card(whole ? '设备 FPS' : '应用 FPS', 'fps', 1, [], point?.source || '暂无可用的帧率数据')}
        {!whole &&
          show('frames') &&
          card(
            '卡顿次数',
            'jank',
            4,
            ['slow', 'severe'],
            has('frames')
              ? '累计慢帧 ' +
                  sum('slow') +
                  ' · 卡顿 ' +
                  sum('jank') +
                  ' · 严重 ' +
                  sum('severe') +
                  ' · 卡顿率 ' +
                  (totalFrames ? fmt(((stats.jank?.sum ?? 0) * 100) / totalFrames) + '%' : '—')
              : '等待应用在前台渲染或设备未提供逐帧数据'
          )}
        {!whole &&
          show('heap') &&
          card(
            '内存详情 · PSS',
            'pss',
            2,
            ['java', 'native', 'graphics'],
            '单位 MiB · 每 3 秒或更长时间采样一次'
          )}
        {show('network') &&
          card(
            '下载速度',
            'down',
            0,
            ['up'],
            '累计下载 ' +
              sum('received') +
              ' KiB · 上传 ' +
              sum('sent') +
              ' KiB' +
              (whole ? '' : ' · 按 UID 统计')
          )}
        {show('battery') &&
          card(
            '电池温度',
            'temperature',
            3,
            ['cpuTemp'],
            '电量 ' + read('level', current('level')) + ' · 电压 ' + read('voltage', current('voltage'))
          )}
      </div>
      {history && <p>移动鼠标可联动查看同一时刻的指标。统计仅包含有效样本。</p>}
    </>
  )
}

export function Indicators({ view }: { view: PerfView }) {
  const { options, stats } = view
  const whole = options.mode === 'device'
  const cells: Metric[] = []
  if (options.groups.includes('cpu')) cells.push('cpu')
  if (options.groups.includes('memory')) cells.push(whole ? 'memory' : 'rss')
  if (!whole && options.groups.includes('heap')) cells.push('pss')
  if (options.groups.includes('frames')) cells.push('fps')
  if (options.groups.includes('network')) cells.push('down', 'up')
  if (options.groups.includes('battery') && cells.length < 6) cells.push('temperature')
  return (
    <div className="perf-indicators">
      {cells.map((k) => {
        const v = readingAt(view, k)
        return (
          <div key={k} title={'有效采样 ' + (stats[k]?.count ?? 0)}>
            <span>
              {k === 'down' ? <ArrowDown size={12} /> : k === 'up' ? <ArrowUp size={12} /> : null}
              {measurements[k][0]}
            </span>
            <b>
              {fmt(v)} <small>{unit(k)}</small>
            </b>
          </div>
        )
      })}
    </div>
  )
}
