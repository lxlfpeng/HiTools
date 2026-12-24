import { useEffect, useState, memo, type ReactNode } from 'react'
import { Temporal } from '@js-temporal/polyfill'
import { ArrowLeftRight, CalendarDays, Clock3, Code2 } from 'lucide-react'
import { Copy } from './shared'
import { useApp } from '../store'
import './time.scss'

import {
  auto,
  ms,
  sec,
  bj,
  zoned,
  detect,
  calculate,
  epoch,
  wall,
  parse,
  timestamp,
  shiftAmount,
  type convertBatch
} from './timeOps'
import { useRef, useLayoutEffect } from 'react'
const zones = [
  ...new Set([
    bj,
    'UTC',
    'Asia/Hong_Kong',
    'Asia/Tokyo',
    'Asia/Singapore',
    'Europe/London',
    'Europe/Paris',
    'America/New_York',
    'America/Los_Angeles',
    'Australia/Sydney',
    ...Intl.supportedValuesOf('timeZone')
  ])
]
function Result({
  result,
  title = '转换结果',
  detail
}: {
  result: ReturnType<typeof calculate>
  title?: string
  detail?: string
}) {
  return (
    <div className="time-result">
      <div>
        {title}
        <Copy value={result.error ? '' : result.value} />
      </div>
      <output className={result.error ? 'invalid' : ''}>{result.value}</output>
      {detail && <div>{detail}</div>}
    </div>
  )
}
function Field({
  title,
  children,
  fill,
  action = '填入当前'
}: {
  title: string
  children: ReactNode
  fill?: () => void
  action?: string
}) {
  return (
    <div className="time-field">
      <div>
        {title}
        {fill && <button onClick={fill}>{action}</button>}
      </div>
      {children}
    </div>
  )
}
const Choice = memo(function Choice({
  value,
  set,
  items = zones
}: {
  value: string
  set: (v: string) => void
  items?: string[]
}) {
  return (
    <select value={value} className={items === zones ? 'zone' : ''} onChange={(e) => set(e.target.value)}>
      {items.map((v) => (
        <option key={v} value={v}>
          {v === bj ? '北京时间 (UTC+08:00)' : v}
        </option>
      ))}
    </select>
  )
})
function DateInput({
  value,
  set,
  now = Date.now,
  zone = bj
}: {
  value: string
  set: (v: string) => void
  now?: () => number
  zone?: string
}) {
  const [calendar, open] = useState<{
    month: Temporal.PlainDate
    selected: Temporal.PlainDate
    today: Temporal.PlainDate
  }>()
  const input = useRef<HTMLInputElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  function show() {
    const today = zoned(now(), zone).toPlainDate()
    let selected = today
    try {
      selected = Temporal.PlainDate.from(value.trim().slice(0, 10))
    } catch {
      /* Invalid input defaults to today. */
    }
    open({ today, selected, month: selected.with({ day: 1 }) })
  }
  function choose(date: Temporal.PlainDate) {
    const old = value.trim()
    set(date.toString() + (/^[ T]/.test(old.slice(10)) ? old.slice(10) : ''))
    open(undefined)
    input.current?.focus()
  }
  useLayoutEffect(() => {
    const node = popup.current
    if (!node) return
    const rect = input.current!.getBoundingClientRect()
    node.style.left = Math.max(0, Math.min(rect.left, innerWidth - node.offsetWidth)) + 'px'
    node.style.top =
      Math.max(
        0,
        rect.bottom + node.offsetHeight > innerHeight ? rect.top - node.offsetHeight : rect.bottom
      ) + 'px'
    node.focus()
    function close() {
      open(undefined)
    }
    window.addEventListener('resize', close)
    return () => window.removeEventListener('resize', close)
  }, [calendar])
  const month = calendar?.month
  return (
    <div className="date-input">
      <input ref={input} value={value} onChange={(e) => set(e.target.value)} />
      <button title="选择日期" onClick={show}>
        <CalendarDays size={16} />
      </button>
      {calendar && month && (
        <div
          className="flat-overlay"
          onPointerDown={() => open(undefined)}
          onWheel={(e) => e.stopPropagation()}
        >
          <div
            className="calendar"
            role="dialog"
            aria-label="选择日期"
            ref={popup}
            tabIndex={-1}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                open(undefined)
                input.current?.focus()
              }
            }}
          >
            <div>
              <button onClick={() => open({ ...calendar, month: month.subtract({ months: 1 }) })}>‹</button>
              {month.year} 年 {month.month} 月
              <button onClick={() => open({ ...calendar, month: month.add({ months: 1 }) })}>›</button>
            </div>
            <div className="days">
              {Array.from('一二三四五六日', (day) => (
                <span key={day}>{day}</span>
              ))}
              {Array.from({ length: 42 }, (_, i) => {
                const day = i + 2 - month.dayOfWeek
                if (day < 1 || day > month.daysInMonth) return <span key={i} />
                const date = month.with({ day })
                return (
                  <button key={i} aria-pressed={date.equals(calendar.selected)} onClick={() => choose(date)}>
                    {day}
                  </button>
                )
              })}
            </div>
            <button onClick={() => choose(calendar.today)}>今天</button>
          </div>
        </div>
      )}
    </div>
  )
}
const Batch = memo(function Batch() {
  const [input, set] = useState('')
  const [result, display] = useState<{
    rows: ReturnType<typeof convertBatch>
    copy: string
    errors: number
  }>()
  const [status, message] = useState('')
  const [scroll, move] = useState(0)
  const grid = useRef<HTMLDivElement>(null)
  const job = useRef<Worker | null>(null)
  function change(value: string) {
    job.current?.terminate()
    job.current = null
    set(value)
    display(undefined)
    message('')
    move(0)
    grid.current!.scrollTop = 0
  }
  useEffect(() => () => job.current?.terminate(), [])
  function convert() {
    if (job.current) return
    if (!input.trim()) {
      message('请输入时间戳')
      return
    }
    const worker = (job.current = new Worker(new URL('./time.worker.ts', import.meta.url), {
      type: 'module'
    }))
    message('转换中…')
    worker.onmessage = ({ data }) => {
      if (job.current !== worker) return
      display(data)
      message('')
      worker.terminate()
      job.current = null
    }
    worker.onerror = () => {
      if (job.current === worker) {
        message('转换失败，请重试')
        worker.terminate()
        job.current = null
      }
    }
    worker.postMessage(input)
  }
  const rows = result?.rows ?? []
  const start = Math.max(0, Math.floor(scroll / 33) - 3),
    end = Math.min(rows.length, start + 14)
  return (
    <section>
      <h3>
        <ArrowLeftRight />
        批量转换
      </h3>
      <div className="batch">
        <div>
          <Field
            title="输入时间戳（每行一个）"
            fill={() => change('1716105600\n1716192000\n1716278400000')}
            action="填入示例"
          >
            <textarea
              value={input}
              onChange={(e) => change(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  convert()
                }
              }}
            />
          </Field>
          <button className="convert" disabled={!input || status === '转换中…'} onClick={convert}>
            批量转换
          </button>
        </div>
        <div>
          <div className="batch-head">
            转换结果预览　
            {status || (result && '成功 ' + (rows.length - result.errors) + ' · 失败 ' + result.errors)}
            <Copy label="复制结果" value={result?.copy ?? ''} />
          </div>
          <div className="batch-grid" ref={grid} onScroll={(e) => move(e.currentTarget.scrollTop)}>
            <table>
              <thead>
                <tr>
                  <th>原始值</th>
                  <th>转换结果（北京时间）</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {start > 0 && <tr aria-hidden style={{ height: start * 33 }} />}
                {rows.slice(start, end).map((row, i) => (
                  <tr key={start + i}>
                    <td title={row.raw}>{row.raw}</td>
                    <td title={row.value}>{row.value}</td>
                    <td className={row.error ? 'invalid' : 'success'}>{row.error ? '失败' : '成功'}</td>
                  </tr>
                ))}
                {end < rows.length && <tr aria-hidden style={{ height: (rows.length - end) * 33 }} />}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  )
})
function Gap() {
  const today = Temporal.Now.plainDateISO(bj)
  const [a, setA] = useState(today.toString()),
    [b, setB] = useState(today.add({ days: 1 }).toString())
  const [result, show] = useState({ title: '', value: '', detail: '', error: false })
  function compare() {
    const days = !a.includes(':') && !b.includes(':')
    try {
      const delta = parse(b, 'UTC') - parse(a, 'UTC')
      const n = Math.abs(delta)
      const d = Math.floor(n / 86400000)
      show({
        title: days ? '相差天数' : '时间差（结束减去开始）',
        error: false,
        value: days
          ? d + ' 天'
          : (delta < 0 ? '提前 ' : '') +
            d +
            ' 天 ' +
            (Math.floor(n / 3600000) % 24) +
            ' 小时 ' +
            (Math.floor(n / 60000) % 60) +
            ' 分 ' +
            (Math.floor(n / 1000) % 60) +
            ' 秒' +
            (n % 1000 ? ' ' + (n % 1000) + ' 毫秒' : ''),
        detail: days ? '包含首尾日期  ·  ' + (d + 1) + ' 天' : '合计 ' + delta / 1000 + ' 秒'
      })
    } catch {
      show({ title: '计算结果', value: '—', detail: '请输入有效的日期或日期时间', error: true })
    }
  }
  useEffect(compare, [a, b])
  return (
    <section>
      <h3>
        <CalendarDays />
        日期差值计算
      </h3>
      <div className="gap">
        <div>
          <div className="two">
            <Field
              title="开始时间"
              fill={() => {
                setA(b)
                setB(a)
              }}
              action="交换"
            >
              <DateInput value={a} set={setA} />
            </Field>
            <Field title="结束时间">
              <DateInput value={b} set={setB} />
            </Field>
          </div>
          <div className="batch-head">
            可追加时间 HH:mm:ss.SSS
            <button className="convert" onClick={compare}>
              计算差值
            </button>
          </div>
        </div>
        <Result result={result} title={result.title} detail={result.detail} />
      </div>
    </section>
  )
}
const shiftUnits = ['毫秒', '秒', '分钟', '小时', '天', '周', '月', '年']
export default function Timestamp() {
  const active = useApp((s) => s.routes[s.cursor] === 'timestamp')
  const [now, tick] = useState(Date.now)
  const [paused, pause] = useState(false)
  const [stamp, setStamp] = useState(String(now)),
    [date, setDate] = useState(() => wall(now))
  const [z1, zone1] = useState(bj),
    [z2, zone2] = useState(bj),
    [z3, zone3] = useState(bj)
  const [u1, unit1] = useState(auto),
    [u2, unit2] = useState(ms),
    [u3, unit3] = useState(ms)
  const [amount, setAmount] = useState('1'),
    [dir, direction] = useState('之后 (+)'),
    [unit, setUnit] = useState('小时')
  useEffect(() => {
    if (paused || !active) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [paused, active])
  const current = () => (paused ? now : Date.now())
  const [base, shift] = useState(now)
  useEffect(() => shift(current()), [unit, dir, amount, z3, u3, paused])
  const result = calculate(() => {
    const count = shiftAmount(amount)
    const key = ['milliseconds', 'seconds', 'minutes', 'hours', 'days', 'weeks', 'months', 'years'][
      shiftUnits.indexOf(unit)
    ]
    return timestamp(
      zoned(base, z3).add({ [key]: count * (dir.includes('+') ? 1 : -1) }).epochMilliseconds,
      u3
    )
  })
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone
  return (
    <div className="time-page">
      <section className="time-banner">
        <div className="clock-art">
          <i />
        </div>
        <div>
          <h1>时间戳转换工具</h1>Unix 时间戳、北京时间与秒 / 毫秒互转
        </div>
      </section>
      <section className="live">
        <div className="two">
          <div>
            <Clock3 />
            <div>
              当前北京时间<b>{wall(now - (now % 1000))}</b>
              {new Intl.DateTimeFormat('zh-CN', { weekday: 'long', timeZone: bj }).format(now)}
            </div>
          </div>
          <div>
            <Code2 />
            <div>
              当前时间戳<b>{now}</b>
              <Copy label="复制毫秒" value={String(now)} />
              <Copy label="复制秒" value={timestamp(now, sec)} />
            </div>
          </div>
        </div>
        <div className="live-status">
          <strong className={paused ? '' : 'success'}>
            ●　{paused ? '已暂停刷新' : '实时更新中，每秒自动刷新'}
          </strong>
          <button onClick={() => pause(!paused)}>{paused ? '继续' : '暂停'}</button>
          <span>
            本地时区　{local} (UTC{zoned(now, local).offset})
          </span>
        </div>
      </section>
      <section>
        <h3>
          <ArrowLeftRight />
          单个转换
        </h3>
        <div className="columns">
          <div>
            <b>
              <Clock3 />
              时间戳 → 日期时间
            </b>
            <Field
              title="时间戳（秒 / 毫秒）"
              fill={() => setStamp(timestamp(current(), u1 === sec ? sec : ms))}
            >
              <input aria-label="时间戳" value={stamp} onChange={(e) => setStamp(e.target.value)} />
            </Field>
            <Field
              title={u1 === auto && /^[+-]?\d+$/.test(stamp) ? '自动识别  ·  ' + detect(stamp) : '输入单位'}
            >
              <Choice value={u1} set={unit1} items={[auto, sec, ms]} />
            </Field>
            <Field title="目标时区">
              <Choice value={z1} set={zone1} />
            </Field>
            <button className="convert" onClick={() => setStamp(stamp.trim())}>
              转换
            </button>
            <Result result={calculate(() => wall(epoch(stamp, u1), z1))} />
          </div>
          <div>
            <b>
              <CalendarDays />
              日期时间 → 时间戳
            </b>
            <Field title="选择日期时间" fill={() => setDate(wall(current(), z2))}>
              <DateInput now={current} zone={z2} value={date} set={setDate} />
            </Field>
            <Field title="时间基准">
              <Choice value={z2} set={zone2} />
            </Field>
            <Field title="输出单位">
              <Choice value={u2} set={unit2} items={[ms, sec]} />
            </Field>
            <button className="convert" onClick={() => setDate(date.trim())}>
              转换
            </button>
            <Result result={calculate(() => timestamp(parse(date, z2), u2))} />
          </div>
          <div>
            <b>
              <Clock3 />
              当前时间 ± 偏移计算
            </b>
            <div className="shift">
              <Field title="数值">
                <input value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Field>
              <Field title="单位">
                <Choice value={unit} set={setUnit} items={shiftUnits} />
              </Field>
              <Field title="方向">
                <Choice value={dir} set={direction} items={['之后 (+)', '之前 (-)']} />
              </Field>
            </div>
            <Field title="基准时区">
              <Choice value={z3} set={zone3} />
            </Field>
            <Field title="输出单位">
              <Choice value={u3} set={unit3} items={[ms, sec]} />
            </Field>
            <button className="convert" onClick={() => shift(current())}>
              计算
            </button>
            <Result title="计算结果" result={result} />
          </div>
        </div>
      </section>
      <Batch />
      <Gap />
    </div>
  )
}
