import { useEffect, useState, type RefObject } from 'react'
import { RefreshCw, X } from 'lucide-react'
import { position, type CastCommand, type CastTools } from '../../../../../shared/screencast'
import type { Sample } from '../../../../../shared/adb'
import { parseHierarchy } from '../layoutTree'
import { rates } from '../rates'

const adb = window.desktop.adb
export const initialLayers = { coordinates: false, layout: false, metrics: false }
type Layers = typeof initialLayers
const labels = { coordinates: '触摸坐标', layout: '控件边界', metrics: '性能悬浮窗' }
export const modes = { idle: '', record: '正在记录操作', play: '正在回放', sync: '同步至', follow: '跟随' }
export function Tools({
  state,
  scope,
  layers,
  setLayers,
  close,
  command,
  refresh
}: {
  state: CastTools
  scope?: string
  layers: Layers
  setLayers: (layers: Layers) => void
  close: () => void
  command: (cmd: CastCommand) => void
  refresh: () => void
}) {
  const [feedback, report] = useState('')
  const [busy, setBusy] = useState(false)
  async function file(action: 'loadActions' | 'saveActions') {
    setBusy(true)
    report('')
    try {
      report(await adb.castMedia(action, undefined, scope))
    } catch (e) {
      report(e instanceof Error ? e.message.replace(/^.*Error: /, '') : '操作文件读取失败')
    } finally {
      setBusy(false)
    }
  }
  const [selected, select] = useState<string[]>([])
  const { mode, count, peers } = state
  const ids = selected.filter((id) => peers.some((p) => p.id === id))
  function run(cmd: CastCommand) {
    command(cmd)
    close()
  }
  return (
    <dialog
      className="cast-tools"
      aria-label="投屏工具"
      onCancel={close}
      ref={(el) => {
        if (el && !el.open) el.showModal()
      }}
    >
      <h2>
        投屏工具
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </h2>
      {(Object.keys(labels) as (keyof Layers)[]).map((key) => (
        <label key={key}>
          {labels[key]}
          <input
            type="checkbox"
            checked={layers[key]}
            onChange={(e) => setLayers({ ...layers, [key]: e.target.checked })}
          />
        </label>
      ))}
      {layers.layout && (
        <button
          className="cast-tool-action"
          onClick={() => {
            refresh()
            close()
          }}
        >
          <RefreshCw />
          刷新布局快照
        </button>
      )}
      <h3>操作录制与回放{count > 0 && <small>{(state.duration / 1000).toFixed(1)} 秒</small>}</h3>
      {mode === 'idle' ? (
        <>
          <div className="cast-actions">
            {count ? (
              <button className="cast-tool-action" disabled={busy} onClick={() => run({ action: 'play' })}>
                在当前设备回放 · {count} 条
              </button>
            ) : (
              <button className="cast-tool-action" disabled={busy} onClick={() => run({ action: 'record' })}>
                开始记录操作
              </button>
            )}
            <button disabled={busy} onClick={() => void file(count ? 'saveActions' : 'loadActions')}>
              {count ? '导出操作' : '导入操作'}
            </button>
          </div>
          {count > 0 && (
            <div className="cast-clear">
              <button
                disabled={busy}
                onClick={() => {
                  command({ action: 'clear' })
                  report('')
                }}
              >
                清空操作
              </button>
            </div>
          )}
          {feedback && (
            <p className="cast-feedback" role="status">
              {feedback}
            </p>
          )}
          <p>
            {count
              ? '确认页面一致后再回放。记录可能包含敏感点按，导出为本地 JSON 文件。'
              : '记录触摸、滚轮和导航键，最多 3 分钟或 2 万条。断开或旋转前请导出。仅导入可信文件。'}
          </p>
        </>
      ) : (
        <button className="cast-tool-action" onClick={() => run({ action: 'stop' })}>
          停止操作
        </button>
      )}
      {mode === 'idle' && (
        <>
          <h3>多设备同步控制</h3>
          {peers.length ? (
            <>
              {peers.map((p) => (
                <label key={p.id}>
                  <span>{p.name}</span>
                  <input
                    type="checkbox"
                    aria-label={p.name}
                    checked={ids.includes(p.id)}
                    onChange={(e) =>
                      select(e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))
                    }
                  />
                </label>
              ))}
              <button
                className="cast-tool-action"
                disabled={!ids.length}
                onClick={() => run({ action: 'sync', ids })}
              >
                开始同步
              </button>
              <p>勾选的设备将同步触摸、滚轮和导航键。请确认页面一致。</p>
            </>
          ) : (
            <p>请先用「实时投屏」打开其他设备，保持相同的横竖屏方向。</p>
          )}
        </>
      )}
    </dialog>
  )
}

function StreamStats({ video, received }: { video: HTMLVideoElement; received: () => number }) {
  const [text, set] = useState('')
  useEffect(() => {
    function sample() {
      const q = video.getVideoPlaybackQuality()
      return { time: performance.now(), frames: q.totalVideoFrames - q.droppedVideoFrames, bytes: received() }
    }
    let last = sample()
    const timer = setInterval(() => {
      const next = sample()
      const ms = next.time - last.time
      if (ms > 0) {
        const fps = Math.max(0, Math.round((1000 * (next.frames - last.frames)) / ms))
        const rate = Math.max(0, (8 * (next.bytes - last.bytes)) / ms / 1000)
        set('投屏 ' + fps + ' FPS  ·  ' + rate.toFixed(2) + ' Mbps')
      }
      last = next
    }, 1000)
    return () => clearInterval(timer)
  }, [video, received])
  return text ? <span>{text}</span> : null
}

function Performance({ scope }: { scope?: string }) {
  const [text, set] = useState('性能采样中…')
  useEffect(() => {
    let previous: Sample | undefined
    let done = false
    let timer: number
    async function sample() {
      try {
        const data = await adb.castInspect('sample', scope)
        if (done) return
        const { cpu, fps } = rates(data, previous)
        previous = data
        const memory = (100 * data.used) / data.total
        set(
          [
            'CPU ' + (cpu.cpu ?? '—') + '%',
            '内存 ' + (Number.isFinite(memory) ? Math.round(memory) : '—') + '%',
            '设备 ' + (Number.isFinite(fps) ? fps : '—') + ' FPS'
          ].join('  ·  ')
        )
      } catch {
        if (!done) set('暂时无法读取性能数据')
      } finally {
        if (!done) timer = window.setTimeout(sample, 1500)
      }
    }
    void sample()
    return () => {
      done = true
      clearTimeout(timer)
    }
  }, [scope])
  return <span>{text}</span>
}

export function Overlay({
  video,
  received,
  scope,
  layers,
  revision,
  refresh
}: {
  video: RefObject<HTMLVideoElement | null>
  received: () => number
  scope?: string
  layers: Layers
  revision: number
  refresh: () => void
}) {
  const [point, setPoint] = useState<ReturnType<typeof position>>(null)
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [layout, setLayout] = useState<string>('')
  const [status, setStatus] = useState('')
  const el = video.current!
  const width = el.videoWidth,
    height = el.videoHeight
  const { coordinates, metrics, layout: showLayout } = layers
  useEffect(() => {
    if (!coordinates && !showLayout) return
    let active = true
    setLayout('')
    setStatus(showLayout ? '正在读取布局…' : '')
    async function load() {
      const display = await adb.castInspect('display', scope)
      if (!active) return
      const w = display?.width,
        h = display?.height
      if (!w || !h || Math.abs((w * height) / (h * width) - 1) > 0.04) {
        setSize(undefined)
        if (showLayout) setStatus('无法确认屏幕尺寸，请刷新')
        return
      }
      setSize({ width: w, height: h })
      if (!showLayout) return
      const xml = await adb.castInspect('layout', scope)
      if (!active) return
      const { root, boxes } = parseHierarchy(xml)
      if (
        root.hasAttribute('rotation') &&
        display.rotation != null &&
        Number(root.getAttribute('rotation')) !== display.rotation
      )
        throw Error()
      const path = new Set<string>()
      for (const { x, y, width: w, height: h } of boxes.values()) {
        if (w > 0 && h > 0) path.add('M' + x + ' ' + y + 'h' + w + 'v' + h + 'h-' + w + 'Z')
      }
      setLayout([...path].join(''))
      setStatus(path.size ? '布局快照' : '未找到控件')
    }
    void load().catch(() => {
      if (active && showLayout) setStatus('读取布局失败，请刷新')
    })
    return () => {
      active = false
    }
  }, [coordinates || showLayout, showLayout, width, height, scope, revision])
  useEffect(() => {
    if (!coordinates) return
    function move(e: PointerEvent) {
      setPoint(
        position(
          el.getBoundingClientRect(),
          width,
          height,
          e.clientX,
          e.clientY,
          el.hasPointerCapture(e.pointerId)
        )
      )
    }
    function leave() {
      setPoint(null)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerdown', move)
    el.addEventListener('pointerleave', leave)
    return () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerdown', move)
      el.removeEventListener('pointerleave', leave)
      leave()
    }
  }, [coordinates, el, width, height])
  return (
    <>
      {showLayout && size && layout && (
        <svg className="cast-boundaries" aria-label="控件边界" viewBox={'0 0 ' + width + ' ' + height}>
          <path
            d={layout}
            transform={'scale(' + width / size.width + ' ' + height / size.height + ')'}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      <div className="cast-overlay">
        {metrics && (
          <>
            <Performance scope={scope} />
            <StreamStats video={el} received={received} />
          </>
        )}
        {coordinates && (
          <span>
            {size ? '设备' : '视频'}坐标{'　'}
            {point
              ? 'X ' +
                Math.floor((point.pointerX * (size?.width ?? width)) / width) +
                '　Y ' +
                Math.floor((point.pointerY * (size?.height ?? height)) / height)
              : '—'}
          </span>
        )}
      </div>
      {showLayout && (
        <button
          className="cast-refresh"
          title="刷新布局快照"
          disabled={status === '正在读取布局…'}
          onClick={refresh}
        >
          <RefreshCw />
          {status}
        </button>
      )}
    </>
  )
}
