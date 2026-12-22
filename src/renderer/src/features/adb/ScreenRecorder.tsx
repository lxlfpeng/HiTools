import { useEffect, useRef, useState } from 'react'
import { Circle, Square } from 'lucide-react'
import type { RecordSettings } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import type { RecordingLibrary } from './LocalRecordings'
import { bridge, reason, type useDevice } from './common'

const defaults: RecordSettings = { size: 0, bitrate: 4, seconds: 180, touches: false }
type Phase = 'starting' | 'recording' | 'stopping' | 'receiving'

function Settings({ value, close }: { value: RecordSettings; close: (settings?: RecordSettings) => void }) {
  const [draft, set] = useState(value)
  return (
    <FlatDialog title="录屏设置" okLabel="开始录屏" onCancel={() => close()} onOk={() => close(draft)}>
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

export function useScreenRecorder(
  device: ReturnType<typeof useDevice>,
  library: RecordingLibrary,
  busy: boolean
) {
  const { serial, active } = device
  const clip = library.current
  const preview = useRef(false)
  const [settings, setSettings] = useState(defaults)
  const [dialog, show] = useState<'settings' | 'replace'>()
  const [phase, setPhase] = useState<Phase>()
  const cancelled = useRef<string | null>(null)
  const [touchesUnavailable, warnTouches] = useState(false)
  const [error, fail] = useState('')
  const current = useRef<string | null>(null)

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
      preview.current = false
      if (phase === 'starting' || phase === 'recording') stop()
    }
  }, [active, phase])
  async function start(options: RecordSettings) {
    if (current.current || !active) return
    show(undefined)
    device.clearFeedback()
    fail('')
    preview.current = true
    const id = crypto.randomUUID()
    current.current = id
    warnTouches(false)
    setPhase('starting')
    try {
      const result = await bridge.run(serial, 'recordScreen', id, JSON.stringify(options))
      if (cancelled.current === id) {
        await bridge.run(serial, 'closeMedia', result.url)
        return
      }
      if (current.current !== id) return
      if (result.unverified) {
        fail('未能确认设备身份，录屏已保留，请在「本地录屏」中核对。')
        return
      }
      if (clip) {
        if (!(await playable(result.url))) {
          fail('新视频无法解码，已保留上一段录屏。新视频可在「本地录屏」中查看。')
          return
        }
        if (current.current !== id) return
        await bridge.run(serial, 'replaceRecording', clip.url, result.url)
      }
      if (current.current === id && preview.current) library.select(result.url)
    } catch (e) {
      if (current.current === id) fail(reason(e))
    } finally {
      if (current.current === id) {
        current.current = null
        setPhase(undefined)
      }
    }
  }
  const finishing = phase === 'stopping' || phase === 'receiving'
  const label = phase === 'starting' ? '取消录屏' : '停止录屏'
  const progress =
    phase === 'receiving'
      ? '正在接收视频…'
      : phase === 'stopping'
        ? '正在结束录屏…'
        : phase === 'starting'
          ? '正在启动录屏…'
          : ''
  return {
    recording: !!phase,
    button: phase ? (
      <button
        className="stop-record"
        title={label}
        aria-label={label}
        disabled={finishing}
        onClick={() => stop(phase === 'starting')}
      >
        <Square fill="currentColor" />
        {phase === 'recording' ? <Timer /> : label}
      </button>
    ) : (
      <button title="录屏" disabled={busy || device.busy} onClick={() => show('settings')}>
        <Circle className="record-dot" fill="currentColor" />
      </button>
    ),
    feedback: error ? (
      <div className="adb-info" role="alert">
        <span className="error">{error}</span>
        <button onClick={() => fail('')}>关闭</button>
      </div>
    ) : phase && (progress || touchesUnavailable) ? (
      <div className="adb-info" role="status">
        {progress || '设备未允许自动显示触摸位置，本次录屏将继续'}
      </div>
    ) : null,
    dialog:
      dialog === 'settings' ? (
        <Settings
          value={settings}
          close={(value) => {
            if (!value) return show(undefined)
            setSettings(value)
            if (clip && !clip.saved) show('replace')
            else void start(value)
          }}
        />
      ) : dialog === 'replace' ? (
        <FlatDialog title="重新录屏？" onCancel={() => show(undefined)} onOk={() => void start(settings)}>
          上一次录屏尚未保存。新录屏完成后将替换该视频。
        </FlatDialog>
      ) : null
  }
}
