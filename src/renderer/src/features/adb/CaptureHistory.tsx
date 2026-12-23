import { useEffect, useState } from 'react'
import { FolderOpen, Image, Video } from 'lucide-react'
import { OverviewIcon } from './OverviewIcon'
import type { CaptureItem } from '../../../../shared/adb'
import { FlatDialog } from '../../components/FlatDialog'
import { bridge, bytes, reason } from './common'

export function useCaptureHistory() {
  const [viewer, setViewer] = useState<{ url?: string }>()
  const [clips, setClips] = useState<CaptureItem[]>([])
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
      .run('', 'captureHistory')
      .then((list) => {
        if (pending) setClips(list)
      })
      .catch((e) => warn(reason(e)))
    return () => {
      pending = false
      off()
    }
  }, [])
  return {
    clips,
    viewer,
    open: (url?: string) => setViewer({ url }),
    close: () => setViewer(undefined),
    restoreWarning,
    clearWarning: () => warn('')
  }
}
export type CaptureLibrary = ReturnType<typeof useCaptureHistory>

export function HistoryButton({ library, disabled }: { library: CaptureLibrary; disabled?: boolean }) {
  const { clips, open } = library
  return (
    <button
      title="媒体记录"
      aria-label="媒体记录"
      disabled={disabled}
      aria-haspopup="dialog"
      onClick={() => open(clips.at(-1)?.url)}
    >
      <OverviewIcon name="history" />
    </button>
  )
}

const filters = { all: '全部', image: '截图', video: '录屏' }
const date = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
})

// The library stays available when the selected device changes or disconnects.
export function CaptureHistory({ library }: { library: CaptureLibrary }) {
  const { clips, viewer, open, close } = library
  const [filter, filterBy] = useState<keyof typeof filters>('all')
  const [discard, confirm] = useState(false)
  const [busy, saving] = useState(false)
  const [message, feedback] = useState('')
  const rows = clips.filter((c) => filter === 'all' || filter === c.kind).reverse()
  const clip = rows.find((c) => c.url === viewer?.url) ?? rows[0]
  function choose(url: string) {
    open(url)
    feedback('')
    confirm(false)
  }
  async function action(c: CaptureItem, command: 'saveCapture' | 'closeMedia' | 'revealCapture') {
    saving(true)
    try {
      const result = await bridge.run(c.serial, command, c.url)
      if (command === 'closeMedia') {
        const next = rows.find((r) => r.url !== c.url) ?? clips.find((r) => r.url !== c.url)
        if (next?.kind !== filter) filterBy('all')
        if (next) choose(next.url)
        else close()
      } else feedback(result || '')
    } catch (e) {
      feedback(reason(e))
    } finally {
      saving(false)
    }
  }
  if (!clip)
    return (
      <FlatDialog title="媒体记录" width={400} onCancel={close}>
        <div className="capture-empty">
          <FolderOpen size={34} aria-hidden="true" />
          <strong>暂无截图或录屏</strong>
          <span>在概览里截图或录屏后，就能在这里查看。</span>
        </div>
      </FlatDialog>
    )
  const video = clip.kind === 'video'
  return (
    <FlatDialog
      title="媒体记录"
      width={832}
      onCancel={() => {
        if (!busy) close()
      }}
    >
      <div className="capture-history">
        <div className="history-sidebar">
          <div className="history-filters">
            {(['all', 'image', 'video'] as const).map((key) => (
              <button
                key={key}
                aria-pressed={filter === key}
                disabled={busy || (key !== 'all' && !clips.some((c) => c.kind === key))}
                onClick={() => {
                  filterBy(key)
                  choose(clips.findLast((c) => key === 'all' || c.kind === key)!.url)
                }}
              >
                {filters[key]}
              </button>
            ))}
          </div>
          <div className="history-list" aria-label="历史记录">
            {rows.map((c) => (
              <button
                key={c.url}
                disabled={busy}
                aria-pressed={c.url === clip.url}
                onClick={() => choose(c.url)}
              >
                {c.kind === 'image' ? <Image size={17} /> : <Video size={17} />}
                <span>
                  <strong>{filters[c.kind]}</strong> <time>{date.format(c.createdAt)}</time>
                  <small>
                    {c.width}×{c.height} · {bytes(c.size)} · {c.saved ? '已保存' : '未保存'}
                  </small>
                </span>
              </button>
            ))}
          </div>
        </div>
        <section>
          <div className="history-preview">
            {video ? (
              <video
                key={clip.url}
                src={clip.url}
                controls
                playsInline
                preload="metadata"
                aria-label="本地录屏预览"
                onError={() => feedback('无法播放录屏，请检查文件是否已移动或损坏。')}
              />
            ) : (
              <img
                key={clip.url}
                src={clip.url}
                alt="历史截图"
                onError={() => feedback('无法显示截图，请检查文件是否已移动或损坏。')}
              />
            )}
          </div>
          <div className="history-meta">
            <strong>{clip.fileName || (video ? '未保存的录屏' : '未保存的截图')}</strong>
            <span>
              {clip.serial} · {video ? (clip.audio ? '有声 MP4' : '无声 MP4') : 'PNG'}
            </span>
          </div>
          {!clip.saved && !video && <span className="history-hint">截图仅临时保留，关闭窗口前请保存。</span>}
          {video && clip.warning && <span role="alert">{clip.warning}</span>}
          {video && clip.unverified && (
            <span role="alert">录制结束时未能确认设备身份，请核对视频内容后再保存。</span>
          )}
          {message && <span role="status">{message}</span>}
        </section>
      </div>
      <div className="flat-buttons history-actions">
        {discard ? (
          <>
            <span>{clip.saved ? '仅移除记录，已保存的文件会保留。' : '未保存的内容将丢失，确定移除？'}</span>
            <button disabled={busy} onClick={() => confirm(false)}>
              取消
            </button>
            <button disabled={busy} onClick={() => void action(clip, 'closeMedia')}>
              确认移除
            </button>
          </>
        ) : (
          <>
            <button disabled={busy} onClick={() => confirm(true)}>
              移除
            </button>
            <span className="spacer" />
            {clip.saved && (
              <button disabled={busy} onClick={() => void action(clip, 'revealCapture')}>
                <FolderOpen size={14} />
                显示文件
              </button>
            )}
            <button disabled={busy} className="flat-ok" onClick={() => void action(clip, 'saveCapture')}>
              {video ? '保存 MP4' : '保存 PNG'}
            </button>
          </>
        )}
      </div>
    </FlatDialog>
  )
}
