import { useEffect, useRef, useState } from 'react'
import { OverviewIcon } from './OverviewIcon'
import type { RecordSettings } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import type { CaptureLibrary } from './CaptureHistory'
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
          MP4，请保持设备亮屏和方向不变。切换标签页或达到时长上限时自动停止。断开设备后可在「媒体记录」中保存视频。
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

export function useScreenRecorder(
  device: ReturnType<typeof useDevice>,
  library: CaptureLibrary,
  busy: boolean
) {
  const { serial, active } = device
  const preview = useRef(false)
  const [settings, setSettings] = useState(defaults)
  const [dialog, show] = useState<'settings'>()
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
        fail('未能确认设备身份，录屏已保留，请在「媒体记录」中核对。')
        return
      }
      if (current.current === id && preview.current) library.open(result.url)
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
        <span className="recording-pill">{phase === 'recording' ? <Timer /> : label}</span>
      </button>
    ) : (
      <button
        className="start-record"
        title="录屏"
        disabled={busy || device.busy}
        onClick={() => show('settings')}
      >
        <OverviewIcon name="record" />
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
            void start(value)
          }}
        />
      ) : null
  }
}
