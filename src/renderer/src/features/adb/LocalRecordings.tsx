import { useEffect, useState } from 'react'
import { Film } from 'lucide-react'
import type { Recording } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { bridge, bytes, reason } from './common'

export function useRecordings(sessionId?: number) {
  const [selected, select] = useState('')
  const [clips, setClips] = useState<Recording[]>([])
  const [restoreWarning, warn] = useState('')
  useEffect(() => {
    let pending = true
    const off = bridge.onRecording((event) => {
      if (event.state === 'library') {
        pending = false
        setClips(event.clips)
      } else if (event.state === 'restoreFailed') {
        warn(event.serial + ' 未能恢复「显示触摸位置」，请在设备的开发者选项中检查。')
      }
    })
    void bridge
      .run('', 'recordings')
      .then((list) => {
        if (pending) setClips(list)
      })
      .catch((e) => warn(reason(e)))
    return () => {
      pending = false
      off()
    }
  }, [])
  const current =
    sessionId === undefined ? undefined : clips.find((c) => c.selected && c.sessionId === sessionId)
  return { current, clips, selected, select, restoreWarning, clearWarning: () => warn('') }
}
export type RecordingLibrary = ReturnType<typeof useRecordings>

export function RecordingsButton({ library, disabled }: { library: RecordingLibrary; disabled?: boolean }) {
  const { clips, current, select } = library
  return (
    <button
      title="本地录屏"
      aria-label="本地录屏"
      disabled={disabled || !clips.length}
      onClick={() => select((current ?? clips[clips.length - 1]).url)}
    >
      <Film />
      {!!clips.length && <span aria-hidden="true">{clips.length}</span>}
    </button>
  )
}

// Keep this view outside the keyed device panels so it works even with no
// ADB connection, including when a disconnect happens during a save dialog.
export function LocalRecordings({ library }: { library: RecordingLibrary }) {
  const { clips, selected, select } = library
  const [discard, confirm] = useState(false)
  const [busy, saving] = useState(false)
  const [message, feedback] = useState('')
  const clip = clips.find((c) => c.url === selected)
  function open(url: string) {
    select(url)
    feedback('')
    confirm(false)
  }
  async function action(c: Recording, remove = false) {
    saving(true)
    try {
      if (remove) {
        await bridge.run(c.serial, 'closeMedia', c.url)
        open('')
      } else {
        feedback(await bridge.run(c.serial, 'saveRecording', c.url))
      }
    } catch (e) {
      feedback(reason(e))
    } finally {
      saving(false)
    }
  }
  if (!clip) return null
  return (
    <FlatDialog
      title="本地录屏"
      width={560}
      onCancel={() => {
        if (!busy) open('')
      }}
    >
      <div className="local-recordings">
        <select
          aria-label="选择本地录屏"
          disabled={busy}
          value={clip.url}
          onChange={(e) => open(e.target.value)}
        >
          {clips.map((c, i) => (
            <option key={c.url} value={c.url}>
              {i + 1}. {c.serial} · {c.width}×{c.height} · {bytes(c.size)} · {c.audio ? '有声 · ' : ''}
              {c.saved ? '已保存' : '未保存'}
            </option>
          ))}
        </select>
        {clip.warning && <span role="alert">{clip.warning}</span>}
        {clip.unverified && <span role="alert">录制结束时未能确认设备身份，请核对视频内容后再保存。</span>}
        <video
          key={clip.url}
          src={clip.url}
          controls
          playsInline
          preload="metadata"
          aria-label="本地录屏预览"
          onError={() => feedback('无法播放录屏，请保存后在本地查看')}
        />
        {message && <span role="status">{message}</span>}
        <div className="flat-buttons">
          {discard ? (
            <>
              <span>确定移除这段本地录屏？</span>
              <button disabled={busy} onClick={() => confirm(false)}>
                取消
              </button>
              <button disabled={busy} onClick={() => void action(clip, true)}>
                确认移除
              </button>
            </>
          ) : (
            <>
              <button disabled={busy} onClick={() => confirm(true)}>
                移除
              </button>
              <button disabled={busy} className="flat-ok" onClick={() => void action(clip)}>
                保存 MP4
              </button>
            </>
          )}
        </div>
      </div>
    </FlatDialog>
  )
}
