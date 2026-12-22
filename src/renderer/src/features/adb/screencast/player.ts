import {
  ReadableStream,
  BufferedReadableStream,
  WritableStream,
  TransformStream,
  type ReadableStreamDefaultController
} from '@yume-chan/stream-extra'
import { AndroidScreenPowerMode, ScrcpyOptions3_3_3, ScrcpyControlMessageSerializer } from '@yume-chan/scrcpy'
import {
  WebCodecsVideoDecoder,
  InsertableStreamVideoFrameRenderer
} from '@yume-chan/scrcpy-decoder-webcodecs'
import type { CastCapabilities, CastSettings, CastCommand, CastTools } from '../../../../../shared/screencast'
import { maxTextBytes, textSize } from '../../../../../shared/screencast'
import { audioPlayer, type Sound } from './audio'
import { pacedPreview } from './preview'
import { bindControls } from './controls'

export function play(
  video: HTMLVideoElement,
  settings: CastSettings,
  fail: (message: string, pause?: boolean) => void,
  connected: (value: boolean) => void,
  sound: (s: Sound) => void,
  notice: (s: string) => void,
  update: (tools: CastTools) => void,
  capability: (value: CastCapabilities) => void,
  retry: () => void,
  muted: boolean,
  automatic: boolean,
  scope?: string
) {
  const { port1: port, port2 } = new MessageChannel()
  // 3.3.4 reuses the 3.3.3 wire protocol in the stable client library.
  const protocol = new ScrcpyOptions3_3_3({ audio: settings.audio, clipboardAutosync: settings.clipboard })
  let decoder: WebCodecsVideoDecoder | undefined
  let preview: ReturnType<typeof pacedPreview> | undefined
  let stopped = false
  let channelOpen = false
  let writable = false
  let viewOnly = false
  let received = 0
  function resize() {
    // The first video frame may precede the control socket. Publish the size once both are ready.
    if (!channelOpen || !video.videoWidth || !video.videoHeight) return
    port.postMessage({ dimensions: { width: video.videoWidth, height: video.videoHeight } })
    writable = true
  }
  const writer = new ScrcpyControlMessageSerializer(protocol)
  const send = (bytes: Uint8Array) => {
    if (writable && !viewOnly) port.postMessage(bytes)
  }
  const focusChanged = () => port.postMessage({ videoFocused: document.activeElement === video })
  if (scope && settings.clipboard) {
    video.addEventListener('focus', focusChanged)
    video.addEventListener('blur', focusChanged)
    focusChanged()
  }
  const audio = settings.audio ? audioPlayer(protocol, port, sound, muted) : undefined
  const controls = bindControls(
    video,
    writer,
    send,
    settings.clipboard
      ? () => {
          if (writable && !viewOnly) port.postMessage('paste')
        }
      : undefined
  )
  let device: ReadableStreamDefaultController<Uint8Array> | undefined
  if (settings.clipboard) {
    const buffered = new BufferedReadableStream(
      new ReadableStream<Uint8Array>({
        start(c) {
          device = c
        }
      })
    )
    const messages = async () => {
      while (!stopped) {
        const [id] = await buffered.readExactly(1)
        await protocol.deviceMessageParsers.parse(id, buffered)
      }
    }
    void messages().catch(() => {
      if (!stopped) error('剪贴板通道异常')
    })
    void protocol.clipboard
      ?.pipeTo(
        new WritableStream({
          write(text: string) {
            if (writable && !viewOnly) port.postMessage({ clipboard: text })
          }
        })
      )
      .catch(() => {})
  }
  let source: ReadableStreamDefaultController<Uint8Array>
  const input = new ReadableStream<Uint8Array>({
    start(c) {
      source = c
    }
  })
  function dispose() {
    if (stopped) return
    stopped = true
    channelOpen = writable = false
    video.removeEventListener('focus', focusChanged)
    video.removeEventListener('blur', focusChanged)
    controls.dispose()
    audio?.close()
    device?.close()
    if (device) protocol.deviceMessageParsers.close()
    port.close()
    source.error(Error('投屏已结束'))
    preview?.dispose()
    decoder?.dispose()
    const stream = video.srcObject as MediaStream | null
    stream?.getTracks().forEach((t) => t.stop())
    video.srcObject = null
  }
  function error(message: string, pause = false) {
    if (stopped) return
    dispose()
    fail(message, pause)
  }
  port.onmessage = ({ data }) => {
    if (stopped) return
    if (data === 'connected') {
      channelOpen = true
      audio?.watch()
      resize()
      connected(true)
    } else if (data === 'disconnected') {
      channelOpen = writable = false
      connected(false)
    } else if (data instanceof Uint8Array) {
      received += data.byteLength
      source.enqueue(data)
    } else if (data.capabilities) {
      viewOnly = !!data.capabilities.viewOnly
      capability(data.capabilities)
    } else if (data.retry) {
      dispose()
      retry()
    } else if (data.audio) audio?.push(data.audio)
    else if (data.audioEnd) audio?.unavailable()
    else if (data.device) device?.enqueue(data.device)
    else if (data.tools) update(data.tools)
    else if (data.notice) notice(data.notice)
    else if (data.clipboard && settings.clipboard) {
      const command = writer.setClipboard({ sequence: 0n, content: data.clipboard, paste: data.paste })
      send(Array.isArray(command) ? command[0] : command)
    } else if (data?.error) error(data.error, data.pause)
  }
  async function decode() {
    if (!WebCodecsVideoDecoder.isSupported || !InsertableStreamVideoFrameRenderer.isSupported)
      throw Error('当前环境不支持 WebCodecs 投屏')
    const bytes = input.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, c) {
          c.enqueue(chunk)
          port.postMessage('ack')
        }
      })
    )
    const { stream, metadata } = await protocol.parseVideoStreamMetadata(bytes)
    if (stopped) return
    preview = pacedPreview(new InsertableStreamVideoFrameRenderer(video), () => error('投屏画面显示失败'))
    decoder = new WebCodecsVideoDecoder({ codec: metadata.codec, renderer: preview })
    await stream.pipeThrough(protocol.createMediaStreamTransformer()).pipeTo(decoder.writable)
    error('投屏已结束')
  }
  window.postMessage({ kind: 'cast:connect', settings: { ...settings, automatic }, scope }, '*', [port2])
  void decode().catch((e) => error('视频解码失败，' + e.message))
  return {
    received: () => received,
    tap: controls.tap,
    wake() {
      if (channelOpen && !writable && !viewOnly) port.postMessage('wake')
    },
    pasteText(content: string) {
      if (viewOnly || !writable || !content || textSize(content) > maxTextBytes) return false
      // The serializer needs its local clipboard handler even when the server's autosync is off.
      const serializer = settings.clipboard
        ? writer
        : new ScrcpyControlMessageSerializer(new ScrcpyOptions3_3_3({ clipboardAutosync: true }))
      const packet = serializer.setClipboard({ sequence: 0n, content, paste: true })
      port.postMessage({ manual: Array.isArray(packet) ? packet[0] : packet })
      return true
    },
    command: (command: CastCommand) => port.postMessage({ command }),
    resize,
    dispose,
    toggleSound: () => audio?.toggle(),
    display: (on: boolean) => {
      if (!writable) return
      const normal = writer.setDisplayPower(AndroidScreenPowerMode.Normal)
      port.postMessage({
        display: on ? normal : writer.setDisplayPower(AndroidScreenPowerMode.Off),
        restore: on ? undefined : normal
      })
    }
  }
}
