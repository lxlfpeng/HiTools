import { useEffect, useState, useMemo } from 'react'
import { ChevronLeft, MonitorSmartphone, Scan, Trash2, Download } from 'lucide-react'
import { FlatDialog } from '../../components/FlatDialog'
import type { AdbResults } from '../../../../shared/adb'
import {
  aggregate,
  duration,
  fmt,
  groupLabels,
  measurements,
  report,
  type Group,
  type PerfOptions,
  type Metric,
  type PerfMeta,
  type Recording
} from '../../../../shared/performance'
import { bridge, reason, matches } from './common'
import { iconUrl } from './iconUrl'
import { PerfCards } from './PerfCards'

type Props = { options: PerfOptions; set: (next: PerfOptions) => void; close: () => void }
export function PerfPicker({ serial, options, set, close }: Props & { serial: string }) {
  const [apps, update] = useState<AdbResults['processApps']>()
  const [q, search] = useState('')
  const [error, fail] = useState('')
  useEffect(() => {
    let closed = false
    bridge
      .run(serial, 'processApps')
      .then((data) => {
        if (!closed) update(data)
      })
      .catch((e) => fail(reason(e)))
    return () => {
      closed = true
    }
  }, [serial])
  const rows = useMemo(
    () =>
      apps?.rows
        .filter((p) => matches((p.label || '') + ' ' + p.id, q))
        .sort(
          (a, b) => Number(a.system) - Number(b.system) || (a.label || a.id).localeCompare(b.label || b.id)
        ),
    [q, apps]
  )
  const base = { groups: options.groups, interval: options.interval }
  return (
    <FlatDialog title="选择监控对象" width={480} onCancel={close}>
      <div className="perf-dialog">
        <div className="perf-modes">
          <button
            onClick={() =>
              set({
                ...base,
                mode: 'device',
                groups: base.groups.some((g) => g !== 'heap') ? base.groups : ['memory']
              })
            }
          >
            <MonitorSmartphone size={16} />
            整机监控
          </button>
          <button onClick={() => set({ ...base, mode: 'follow' })}>
            <Scan size={16} />
            跟随前台
          </button>
        </div>
        <input
          className="rename-field"
          placeholder="搜索应用名称或包名"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <div className="perf-list">
          {error ||
            (!rows
              ? '正在读取应用…'
              : !rows.length
                ? '未找到匹配的应用'
                : rows.map((p) => (
                    <button
                      key={p.id}
                      className="perf-choice"
                      onClick={() =>
                        set({ ...base, mode: 'app', pkg: p.id, label: p.label, user: apps!.user })
                      }
                    >
                      <img src={iconUrl(p)} width={30} height={30} />
                      <span>
                        {p.label || p.id}
                        <small>{p.id}</small>
                      </span>
                      <small>{p.system ? '系统应用' : p.version}</small>
                    </button>
                  )))}
        </div>
      </div>
    </FlatDialog>
  )
}
export function PerfSettings({ options, set, close }: Props) {
  const [groups, change] = useState(options.groups)
  const device = options.mode === 'device'
  const hints = {
    cpu: device ? '总负载、核心负载和频率' : '按应用汇总，保留进程详情',
    memory: device ? '已用内存和使用率' : '进程驻留内存 RSS',
    heap: 'PSS、Java Heap、Native Heap、Graphics',
    frames: device ? '屏幕合成帧率或前台帧率' : '应用 FPS、慢帧和卡顿',
    network: device ? '网络接口速度及累计流量' : 'UID 的上传和下载，可能包含共享 UID 的应用',
    battery: 'CPU 温度、电池温度、电量和电压'
  }
  return (
    <FlatDialog
      title="指标设置"
      width={450}
      onCancel={close}
      okDisabled={!groups.some((g) => !device || g !== 'heap')}
      onOk={() => set({ ...options, groups })}
    >
      <div className="perf-dialog">
        {(Object.keys(groupLabels) as Group[])
          .filter((k) => k !== 'heap' || !device)
          .map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                aria-label={groupLabels[k]}
                checked={groups.includes(k)}
                onChange={(e) => change(e.target.checked ? [...groups, k] : groups.filter((g) => g !== k))}
              />
              <span>
                {groupLabels[k]}
                <small>{hints[k]}</small>
              </span>
            </label>
          ))}
        <small>无法读取显示 —。慢帧超过一帧预算，卡顿超过两帧预算，严重卡顿达到 700 ms。分类可重叠。</small>
      </div>
    </FlatDialog>
  )
}
export function PerfHistory({ initial, close }: { initial?: string; close: () => void }) {
  const [items, list] = useState<PerfMeta[]>()
  const [current, select] = useState(initial)
  const [data, load] = useState<Recording>()
  const [pending, requestDelete] = useState('')
  const [error, fail] = useState('')
  const [saved, show] = useState('')
  const [busy, setBusy] = useState(false)
  const [pkg, choose] = useState('')
  useEffect(() => {
    let active = true
    fail('')
    show('')
    load(undefined)
    choose('')
    requestDelete('')
    if (current)
      bridge
        .run('', 'perfRead', current)
        .then((r) => {
          if (active) load(r)
        })
        .catch((e) => fail(reason(e)))
    else
      bridge
        .run('', 'perfHistory')
        .then((r) => {
          if (active) list(r)
        })
        .catch((e) => fail(reason(e)))
    return () => {
      active = false
    }
  }, [current])
  const points = useMemo(() => data?.points.filter((p) => !pkg || p.pkg === pkg) ?? [], [data, pkg])
  const stats = useMemo(() => aggregate(points), [points])
  async function save(ext: 'csv' | 'json' | 'html') {
    if (!data || busy) return
    setBusy(true)
    fail('')
    show('')
    try {
      if (
        await window.desktop.saveText(report(data, ext), 'HiTools-performance-' + data.meta.start + '.' + ext)
      )
        show(ext.toUpperCase() + ' 已导出')
    } catch (e) {
      fail(reason(e))
    } finally {
      setBusy(false)
    }
  }
  async function remove(id: string) {
    try {
      await bridge.run('', 'perfRemove', id)
      list(items?.filter((m) => m.id !== id))
      requestDelete('')
    } catch (e) {
      fail(reason(e))
    }
  }
  return (
    <FlatDialog title={current ? '性能报告' : '性能历史记录'} width={current ? 850 : 660} onCancel={close}>
      <div className="perf-dialog">
        {current && (
          <div className="perf-exports">
            <button onClick={() => select(undefined)}>
              <ChevronLeft size={15} />
              历史记录
            </button>
            <span className="spacer" />
            <small>{saved}</small>
            {(['csv', 'json', 'html'] as const).map((ext) => (
              <button key={ext} disabled={!data || busy} onClick={() => save(ext)}>
                <Download size={14} />
                导出 {ext.toUpperCase()}
              </button>
            ))}
          </div>
        )}
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <div className="perf-list">
          {current ? (
            data ? (
              <>
                <h3>
                  {data.meta.name} · {data.meta.serial}
                </h3>
                <small>
                  {new Date(data.meta.start).toLocaleString('zh-CN')} · 时长{' '}
                  {duration((data.meta.end ?? data.meta.start) - data.meta.start)}　{data.points.length}{' '}
                  个采样点　{data.meta.options.interval} 秒间隔　{data.meta.reason}
                </small>
                {data.meta.options.mode === 'follow' && (
                  <select aria-label="按应用查看" value={pkg} onChange={(e) => choose(e.target.value)}>
                    <option value="">全部应用 · 导出完整记录</option>
                    {[...new Set(data.points.map((p) => p.pkg).filter(Boolean))].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                )}
                <PerfCards
                  history
                  view={{ points, stats, paused: true, count: points.length, options: data.meta.options }}
                />
                <table>
                  <thead>
                    <tr>
                      <th>指标</th>
                      <th>平均</th>
                      <th>最低</th>
                      <th>峰值</th>
                      <th>有效样本</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(Object.keys(stats) as Metric[]).map((k) => (
                      <tr key={k}>
                        <td>{measurements[k].join(' / ')}</td>
                        <td>{fmt(stats[k]?.avg)}</td>
                        <td>{fmt(stats[k]?.min)}</td>
                        <td>{fmt(stats[k]?.max)}</td>
                        <td>{stats[k]?.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              !error && '正在读取…'
            )
          ) : !items ? (
            !error && '正在读取…'
          ) : !items.length ? (
            '暂时没有性能记录。停止录制后可在这里回看和导出。'
          ) : (
            items.map((m) => (
              <div className="perf-entry" key={m.id}>
                <span>
                  {m.name} · {duration((m.end ?? m.start) - m.start)}
                  <small>
                    {new Date(m.start).toLocaleString('zh-CN')}　{m.serial}　{m.count} 个采样点　{m.reason}
                  </small>
                </span>
                {pending === m.id ? (
                  <>
                    <button onClick={() => remove(m.id)}>确认删除</button>
                    <button onClick={() => requestDelete('')}>取消</button>
                  </>
                ) : (
                  <>
                    <button onClick={() => select(m.id)}>查看报告</button>
                    <button title="删除记录" onClick={() => requestDelete(m.id)}>
                      <Trash2 size={14} />
                    </button>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </FlatDialog>
  )
}
