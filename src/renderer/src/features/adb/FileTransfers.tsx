import { useEffect, useRef, useState } from 'react'
import type { Transfer } from '../../../../shared/adb'
import { bridge, bytes } from './common'

export function useTransfers(serial: string) {
  const [rows, setRows] = useState<Transfer[]>([])
  useEffect(() => {
    let closed = false
    const off = bridge.onTransfer((event) => {
      if (event.serial === serial)
        setRows((old) => [event, ...old.filter((row) => row.id !== event.id)].slice(0, 100))
    })
    // Live updates received while loading must win over the earlier snapshot.
    void bridge
      .run(serial, 'transfers')
      .then((history) => {
        if (closed) return
        setRows((live) => {
          const seen = new Set(live.map((row) => row.id))
          return live.concat(history.filter((row) => !seen.has(row.id))).slice(0, 100)
        })
      })
      .catch(() => {})
    return () => {
      closed = true
      off()
    }
  }, [serial])
  return rows
}
const columns = ['类型', '名称', '来源', '目的地', '耗时', '大小', '状态']
interface Props {
  rows: ReturnType<typeof useTransfers>
  navigating: boolean
  openDestination: (row: Transfer) => void
}

// Luna's virtual grid assumes 20px rows. This history is bounded to 100 entries.
export function FileTransfers({ rows, navigating, openDestination }: Props) {
  const [widths, setWidths] = useState([7, 16, 19, 24, 8, 18, 8])
  const drag = useRef<{ x: number; scale: number; widths: number[] } | null>(null)
  const [now, tick] = useState(Date.now)
  const running = rows.some((row) => !row.ended)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => tick(Date.now()), 500)
    return () => clearInterval(timer)
  }, [running])
  return (
    <div className="transfer-scroll">
      <table aria-label="文件传输">
        <colgroup>
          {columns.map((label, i) => (
            <col key={label} style={{ width: widths[i] + '%' }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((label, i) => (
              <th key={label} scope="col">
                {label}
                {i < columns.length - 1 && (
                  <span
                    className="transfer-resize"
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId)
                      drag.current = {
                        x: e.clientX,
                        scale: 100 / e.currentTarget.closest('table')!.offsetWidth,
                        widths
                      }
                    }}
                    onPointerMove={(e) => {
                      if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                      const { x, scale, widths } = drag.current
                      const delta = Math.max(
                        5 - widths[i],
                        Math.min(widths[i + 1] - 5, (e.clientX - x) * scale)
                      )
                      const next = [...widths]
                      next[i] += delta
                      next[i + 1] -= delta
                      setWidths(next)
                    }}
                    onLostPointerCapture={() => {
                      drag.current = null
                    }}
                  />
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const name = row.source.split(/[/\\]/).pop()
            const upload = row.type === '上传'
            const action = upload ? '打开设备目录' : '在文件夹中显示'
            const size = bytes(row.done) + (row.size === undefined ? '' : ' / ' + bytes(row.size))
            return (
              <tr key={row.id}>
                <td>{row.type}</td>
                <td title={name}>{name}</td>
                <td title={row.source}>{row.source}</td>
                <td title={row.destination}>
                  {row.status === '完成' ? (
                    <button
                      className="transfer-destination"
                      title={action + ' · ' + row.destination}
                      aria-label={action + ' ' + row.destination}
                      disabled={upload && navigating}
                      onClick={() => openDestination(row)}
                    >
                      {row.destination}
                    </button>
                  ) : (
                    row.destination
                  )}
                </td>
                <td>{(Math.max(0, (row.ended ?? now) - row.started) / 1000).toFixed(1)} 秒</td>
                <td title={size}>{size}</td>
                <td>{row.status}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
