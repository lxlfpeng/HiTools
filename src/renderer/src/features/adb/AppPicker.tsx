import { useEffect, useMemo, useState } from 'react'
import { MonitorSmartphone, Scan } from 'lucide-react'
import { FlatDialog } from '../../components/FlatDialog'
import type { AdbResults } from '../../../../shared/adb'
import { bridge, reason, matches } from './common'
import { iconUrl } from './iconUrl'
type AppChoice = { pkg: string; label?: string; user: string; image?: string }
export function AppPicker({
  serial,
  logs,
  select,
  close
}: {
  serial: string
  logs?: boolean
  select: (app: 'all' | 'follow' | AppChoice) => void
  close: () => void
}) {
  const [running, mark] = useState(new Set<string>())
  const [apps, update] = useState<AdbResults['processApps']>()
  const [q, search] = useState('')
  const [error, fail] = useState('')
  useEffect(() => {
    let closed = false
    if (logs)
      void bridge
        .run(serial, 'processes')
        .then((res) => {
          if (!closed) mark(new Set(res.rows.flatMap((r) => (r.pkg ? [r.pkg] : []))))
        })
        .catch(() => {})
    bridge
      .run(serial, 'processApps')
      .then((data) => {
        if (!closed) update(data)
      })
      .catch((e) => fail(reason(e)))
    return () => {
      closed = true
    }
  }, [serial, logs])
  const rows = useMemo(
    () =>
      apps?.rows
        .filter((p) => matches((p.label || '') + ' ' + p.id, q))
        .sort(
          (a, b) =>
            Number(running.has(b.id)) - Number(running.has(a.id)) ||
            Number(a.system) - Number(b.system) ||
            (a.label || a.id).localeCompare(b.label || b.id)
        ),
    [q, apps, running]
  )
  return (
    <FlatDialog title={logs ? '选择日志应用' : '选择监控对象'} width={480} onCancel={close}>
      <div className="perf-dialog">
        <div className="perf-modes">
          <button onClick={() => select('all')}>
            <MonitorSmartphone size={16} />
            {logs ? '全部应用' : '整机监控'}
          </button>
          <button onClick={() => select('follow')}>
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
                        select({
                          pkg: p.id,
                          label: p.label,
                          user: apps!.user,
                          ...(logs ? { image: iconUrl(p) } : {})
                        })
                      }
                    >
                      <img src={iconUrl(p)} width={30} height={30} />
                      <span>
                        {p.label || p.id}
                        <small>{p.id}</small>
                      </span>
                      <small>{running.has(p.id) ? '运行中' : p.system ? '系统应用' : p.version}</small>
                    </button>
                  )))}
        </div>
      </div>
    </FlatDialog>
  )
}
