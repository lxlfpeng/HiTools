import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Camera, Circle, Download, Image, SlidersHorizontal, Square, Video } from 'lucide-react'
import type { RecordSettings } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { CurrentRecording, bridge, bytes, reason, type useDevice } from './common'

const defaults: RecordSettings = { size: 0, bitrate: 4, seconds: 180, touches: false }
type Phase = 'starting' | 'recording' | 'stopping' | 'receiving'

function Settings({ value, close }: { value: RecordSettings; close: (settings?: RecordSettings) => void }) {
  const [draft, set] = useState(value)
  return (
    <FlatDialog title="录屏设置" onCancel={() => close()} onOk={() => close(draft)}>
      <div className="record-settings">
        <label>
          分辨率
          <select value={draft.size} onChange={(e) => set({ ...draft, size: +e.target.value })}>
            <option value={0}>设备原始分辨率</option>
            {[1080, 720, 480].map((size) => (
              <option key={size} value={size}>
                短边最多 {size} 像素
              </option>
            ))}
          </select>
        </label>
        <label>
          码率
          <select value={draft.bitrate} onChange={(e) => set({ ...draft, bitrate: +e.target.value })}>
            {[2, 4, 8, 10].map((n) => (
              <option key={n} value={n}>
                {n} Mbps
              </option>
            ))}
          </select>
        </label>
        <label>
          时长上限
          <select value={draft.seconds} onChange={(e) => set({ ...draft, seconds: +e.target.value })}>
            {[15, 30, 60, 120, 180].map((n) => (
              <option key={n} value={n}>
                {n < 60 ? n + ' 秒' : n / 60 + ' 分钟'}
              </option>
            ))}
          </select>
        </label>
        <label>
          显示触摸位置
          <input
            type="checkbox"
            checked={draft.touches}
            onChange={(e) => set({ ...draft, touches: e.target.checked })}
          />
        </label>
        <p>
          录制无声
          MP4，请保持设备亮屏和方向不变。切换标签页或达到时长上限时自动停止。断开设备后可在「本地录屏」中保存视频。
        </p>
      </div>
    </FlatDialog>
  )
}

function Timer() {
  const [start] = useState(() => performance.now())
  const [seconds, set] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => set(Math.floor((performance.now() - start) / 1000)), 250)
    return () => clearInterval(timer)
  }, [start])
  return (
    <time>{[Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':')}</time>
  )
}

// Only retire a previous recording after Chromium decodes the first frame.
async function playable(url: string) {
  const video = document.createElement('video')
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => resolve(false), 8000)
      video.onloadeddata = () => {
        clearTimeout(timer)
        resolve(video.videoWidth > 0 && video.videoHeight > 0)
      }
      video.onerror = () => {
        clearTimeout(timer)
        resolve(false)
      }
      video.preload = 'auto'
      video.src = url
    })
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}

export function ScreenWorkspace({
  device,
  reading,
  screenshotError,
  toolbar,
  details,
  children
}: {
  device: ReturnType<typeof useDevice>
  reading: boolean
  screenshotError: string
  toolbar: ReactNode
  details: ReactNode
  children: ReactNode
}) {
  const { serial, active, busy } = device
  const [settings, setSettings] = useState(defaults)
  const [dialog, show] = useState<'settings' | 'replace'>()
  const [phase, setPhase] = useState<Phase>()
  const clip = useContext(CurrentRecording)
  const cancelled = useRef<string | null>(null)
  const [video, showVideo] = useState(false)
  const [touchesUnavailable, warnTouches] = useState(false)
  const [error, fail] = useState('')
  const current = useRef<string | null>(null)
  const player = useRef<HTMLVideoElement>(null)

  function stop(cancel = false) {
    const id = current.current
    if (!id) return
    if (cancel) cancelled.current = id
    setPhase('stopping')
    void bridge.run(serial, 'stopRecording', id, cancel ? 'cancel' : '').catch((e) => {
      if (current.current === id) fail(reason(e))
    })
  }

  useEffect(() => {
    const unsubscribe = bridge.onRecording((event) => {
      if (!('id' in event) || event.id !== current.current) return
      warnTouches(event.touchesUnavailable)
      setPhase((prev) => (prev === 'stopping' && event.state === 'recording' ? prev : event.state))
    })
    return () => {
      unsubscribe()
      if (current.current) void bridge.run(serial, 'stopRecording', current.current).catch(() => {})
      current.current = null
    }
  }, [serial])
  useEffect(() => {
    if (!active) {
      show(undefined)
      player.current?.pause()
      if (phase === 'starting' || phase === 'recording') stop()
    }
  }, [active, phase])
  async function start() {
    if (current.current || !active) return
    show(undefined)
    device.clearFeedback()
    fail('')
    player.current?.pause()
    const id = crypto.randomUUID()
    current.current = id
    warnTouches(false)
    setPhase('starting')
    try {
      const result = await bridge.run(serial, 'recordScreen', id, JSON.stringify(settings))
      if (cancelled.current === id) {
        await bridge.run(serial, 'closeMedia', result.url)
        return
      }
      if (current.current !== id || result.unverified) return
      if (clip) {
        if (!(await playable(result.url))) {
          fail('新视频无法解码，已保留上一段录屏。新视频可在「本地录屏」中查看。')
          return
        }
        if (current.current !== id) return
        await bridge.run(serial, 'replaceRecording', clip.url, result.url)
      }
      showVideo(true)
    } catch (e) {
      if (current.current === id) fail(reason(e))
    } finally {
      if (current.current === id) {
        current.current = null
        setPhase(undefined)
      }
    }
  }
  function view(movie: boolean) {
    if (!movie) player.current?.pause()
    device.clearFeedback()
    fail('')
    showVideo(movie)
  }
  const movie = video && clip
  const locked = busy || reading || !!phase
  const warning =
    error ||
    (!phase && movie && movie.warning) ||
    (!phase && !movie && !device.message && !device.error && screenshotError)
  const finishing = phase === 'stopping' || phase === 'receiving'
  return (
    <>
      <div className="device-toolbar screen-tools">
        <button
          className="capture-action"
          aria-label="重新截图"
          title="重新截图"
          disabled={locked}
          onClick={() => {
            view(false)
            device.refresh()
          }}
        >
          <Camera />
          截屏
        </button>
        {phase ? (
          <button
            className="capture-action stop-record"
            disabled={finishing}
            onClick={() => stop(phase === 'starting')}
          >
            <Square fill="currentColor" />
            {phase === 'starting' ? '取消录屏' : '停止录屏'}
          </button>
        ) : (
          <button
            className="capture-action"
            disabled={locked}
            onClick={() => (clip && !clip.saved ? show('replace') : void start())}
          >
            <Circle className="record-dot" fill="currentColor" />
            开始录屏
          </button>
        )}
        <button title="录屏设置" disabled={locked} onClick={() => show('settings')}>
          <SlidersHorizontal />
        </button>
        {!phase && (
          <>
            <i />
            {movie ? (
              <button
                className="capture-action"
                disabled={busy}
                onClick={async () => {
                  const result = await device.run('saveRecording', movie.url)
                  if (result) {
                    fail('')
                  }
                }}
              >
                <Download />
                保存 MP4
              </button>
            ) : (
              toolbar
            )}
            <span className="spacer" />
            {clip && (
              <div className="screen-switch">
                <button title="查看截图" aria-pressed={!video} disabled={locked} onClick={() => view(false)}>
                  <Image />
                </button>
                <button title="查看录屏" aria-pressed={video} disabled={locked} onClick={() => view(true)}>
                  <Video />
                </button>
              </div>
            )}
            <span className="screen-meta">
              {movie
                ? movie.width +
                  '×' +
                  movie.height +
                  (movie.audio ? ' 有声 MP4 ' : ' MP4 ') +
                  bytes(movie.size)
                : details}
            </span>
          </>
        )}
      </div>
      {phase && (
        <div className="record-progress" role="status">
          <div className="record-indicator">
            <Video size={28} />
          </div>
          <strong className={phase === 'recording' ? 'in-progress' : undefined}>
            {phase === 'starting'
              ? '正在启动录屏…'
              : phase === 'recording'
                ? '正在录制设备屏幕'
                : phase === 'receiving'
                  ? '正在接收视频…'
                  : '正在结束录屏…'}
          </strong>
          {phase === 'recording' && <Timer />}
          {touchesUnavailable && <span>设备未允许自动显示触摸位置，本次录屏将继续</span>}
          <span>
            {phase === 'starting'
              ? '请解锁设备并保持亮屏'
              : finishing
                ? '请保持设备连接'
                : '无声 MP4 · ' + settings.bitrate + ' Mbps · 最长 ' + settings.seconds + ' 秒'}
          </span>
        </div>
      )}
      <div className="capture-view" hidden={!!movie || !!phase}>
        {children}
      </div>
      {movie && !phase && (
        <div className="capture-view movie-view">
          <video
            ref={player}
            controls
            playsInline
            preload="metadata"
            aria-label="录屏预览"
            src={movie.url}
            onError={() => fail('无法播放录屏，可保存 MP4 后在本地查看')}
          />
        </div>
      )}
      {warning && (
        <span className="device-message error" role="alert">
          {warning}
        </span>
      )}
      {dialog === 'settings' && (
        <Settings
          value={settings}
          close={(v) => {
            if (v) setSettings(v)
            show(undefined)
          }}
        />
      )}
      {dialog === 'replace' && (
        <FlatDialog title="重新录屏？" onCancel={() => show(undefined)} onOk={() => void start()}>
          上一次录屏尚未保存。新录屏完成后将替换该视频。
        </FlatDialog>
      )}
    </>
  )
}
