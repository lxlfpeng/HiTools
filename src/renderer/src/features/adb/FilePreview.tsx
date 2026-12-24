import { useEffect, useMemo, useState } from 'react'
import escape from 'licia/escape'
import ImageViewer from 'luna-image-viewer/react'
import VideoPlayer from 'luna-video-player/react'
import MusicPlayer from 'luna-music-player/react'
import MusicVisualizer from 'luna-music-visualizer/react'
import TextViewer from 'luna-text-viewer/react'
import 'luna-image-viewer/css'
import 'luna-video-player/css'
import 'luna-music-player/css'
import 'luna-music-visualizer/css'
import 'luna-text-viewer/css'
import { previewFormat, previewLimit } from './previewKind'
import { StructuredPreview } from './StructuredPreview'
import { bridge, reason } from './common'
import type { Entry } from '../../../../shared/adb'

function Music({ url, name, theme }: { url: string; name: string; theme: string }) {
  const [audio, setAudio] = useState<HTMLAudioElement>()
  const track = useMemo(() => ({ title: escape(name), url }), [name, url])
  return (
    <div className="device-music">
      {audio && <MusicVisualizer theme={theme} audio={audio} fftSize={256} />}
      <MusicPlayer theme={theme} audio={track} onCreate={(player) => setAudio(player.getAudio())} />
    </div>
  )
}

export function FilePreview({
  serial,
  path,
  file,
  theme
}: {
  serial: string
  path: string
  file?: Entry
  theme: string
}) {
  const [error, fail] = useState('')
  const [data, setData] = useState<{ text?: string; image?: string; url?: string }>()
  const listed = file?.sourceVersion ?? file?.version
  const kind =
    !file || file.dir
      ? 'none'
      : /\.pdf$/i.test(path)
        ? 'pdf'
        : /\.(mp4|m4v|webm|mov|avi|mkv)$/i.test(path)
          ? 'video'
          : /\.(mp3|m4a|wav|flac|ogg|aac|opus)$/i.test(path)
            ? 'audio'
            : /\.(png|gif|bmp|jpe?g|webp|avif)$/i.test(path)
              ? 'image'
              : 'text'
  useEffect(() => {
    if (kind === 'none') return
    let closed = false,
      lease = ''
    const release = () => {
      if (lease) void bridge.run(serial, 'closeMedia', lease).catch(() => {})
    }
    async function load() {
      try {
        if (kind === 'text') {
          const result = await bridge.run(serial, 'preview', path, '', listed)
          if (!closed) setData(result)
        } else {
          lease = await bridge.run(serial, 'media', path, '', listed)
          if (closed) release()
          else setData({ url: lease })
        }
      } catch (e) {
        if (!closed) fail(reason(e))
      }
    }
    void load()
    return () => {
      closed = true
      release()
    }
  }, [serial, path, kind, listed])
  if (!file || file.dir || !data || error)
    return (
      <div className="device-placeholder">
        {!file ? '未选择文件' : file.dir ? '暂无预览' : error || '正在加载…'}
      </div>
    )
  if (data.image || kind === 'image')
    return (
      <ImageViewer
        theme={theme}
        image={data.image || data.url!}
        onCreate={(viewer) => viewer.on('error', () => fail('无法预览图片，请检查设备连接或下载后查看。'))}
      />
    )
  if (kind === 'pdf') return <iframe title={file.name} src={data.url} />
  if (kind === 'video')
    return (
      <VideoPlayer
        theme={theme}
        url={data.url}
        hotkey={false}
        onCreate={(player) => player.on('error', () => fail('无法预览视频，请检查设备连接或下载后播放。'))}
      />
    )
  if (kind === 'audio') return <Music name={file.name} url={data.url!} theme={theme} />
  const text = data.text || ''
  const format = previewFormat(path, text)
  const truncated = text.length > previewLimit
  const visible = text.slice(0, previewLimit)
  if (format) return <StructuredPreview text={visible} format={format} truncated={truncated} />
  return (
    <TextViewer
      theme={theme}
      text={truncated ? visible + '\n…（仅预览前 100,000 个字符）' : visible}
      escape
      wrapLongLines
    />
  )
}
