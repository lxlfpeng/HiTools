import { useEffect, useState } from 'react'
import type { Sample } from '../../../../shared/adb'
import { Status, useRead } from './common'
import { rates } from './rates'

function Chart({
  title,
  color,
  unit,
  values,
  max = 100
}: {
  title: string
  color: string
  unit: string
  values: number[]
  max?: number
}) {
  const value = values.at(-1)
  const points = values
    .map((v, i) =>
      Number.isFinite(v) ? (60 - values.length + i) * 10 + ',' + (88 - Math.min(1, v / max) * 84) : ''
    )
    .join(' ')
  return (
    <div className="adb-chart">
      <div>
        {title}
        <strong style={{ color }}>
          {value !== undefined && Number.isFinite(value) ? value + unit : '—'}
        </strong>
      </div>
      <svg viewBox="0 0 590 90" preserveAspectRatio="none">
        {points.trim() && (
          <>
            <polygon
              fill={color}
              opacity=".12"
              points={points.trim().split(',')[0] + ',90 ' + points + ' 590,90'}
            />
            <polyline stroke={color} fill="none" vectorEffect="non-scaling-stroke" points={points} />
          </>
        )}
      </svg>
    </div>
  )
}
export function Performance() {
  const [paused, pause] = useState(false)
  const [samples, update] = useState<Sample[]>([])
  const s = useRead('sample', '', 1000, paused)
  useEffect(() => {
    const sample = s.data
    if (sample) update((old) => [...old.slice(-60), sample])
  }, [s.data])
  const data = samples.at(-1)
  const history = samples.slice(1).map((item, i) => rates(item, samples[i]))
  const known = (n: number, suffix: string) => (Number.isFinite(n) ? n + suffix : '—')
  return (
    <>
      <div className="adb-bar">
        <button onClick={() => pause(!paused)}>{paused ? '继续' : '暂停'}</button>
        <button onClick={() => update([])}>清空曲线</button>
        <span className="spacer" />
        {data && (
          <>
            已运行 {Math.floor(data.uptime / 3600)} 小时 {Math.floor((data.uptime / 60) % 60)} 分钟　电池{' '}
            {known(data.level, '%')}　{known(data.temperature, ' °C')}　{known(data.voltage, ' V')}
          </>
        )}
      </div>
      <div className="adb-scroll">
        <Chart title="CPU 使用率" unit="%" color="var(--success)" values={history.map((h) => h.cpu.cpu)} />
        <div className="adb-cores">
          {data?.cpu.slice(1).map(({ id, mhz }) => (
            <Chart
              key={id}
              color="var(--success)"
              title={id.toUpperCase() + (mhz ? ' · ' + mhz + ' MHz' : '')}
              unit="%"
              values={history.map((h) => h.cpu[id])}
            />
          ))}
        </div>
        <Chart
          title={'内存　/ ' + (data ? Math.round(data.total / 1024) : '—') + ' MiB'}
          color="var(--accent-link)"
          values={samples.slice(-60).map((item) => Math.round(item.used / 1024))}
          unit=" MiB"
          max={(data?.total || 1024) / 1024}
        />
        <Chart
          title={'前台应用 FPS　' + (data?.foreground || '')}
          color="var(--warning)"
          values={history.map((h) => h.fps)}
          unit=" FPS"
          max={Math.max(60, ...history.map((h) => h.fps || 0))}
        />
      </div>
      <Status state={{ ...s, reading: false }}>
        {paused ? '已暂停' : '最近 60 次采样'}　FPS 根据前台应用渲染帧数估算，无法读取时显示 —
      </Status>
    </>
  )
}
