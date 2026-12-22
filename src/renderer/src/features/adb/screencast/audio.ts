import {
  ReadableStream,
  WritableStream,
  TransformStream,
  type ReadableStreamDefaultController
} from '@yume-chan/stream-extra'
import type { ScrcpyOptions3_3_3 } from '@yume-chan/scrcpy'

export type Sound =
  '关闭' | '正在连接音频' | '音频播放中' | '音频暂时中断' | '音频不可用' | '点击播放声音' | '已静音'

export function audioPlayer(
  protocol: ScrcpyOptions3_3_3<boolean>,
  port: MessagePort,
  state: (s: Sound) => void,
  initiallyMuted: boolean
) {
  let source: ReadableStreamDefaultController<Uint8Array>
  const input = new ReadableStream<Uint8Array>({
    start(c) {
      source = c
    }
  })
  let decoder: AudioDecoder | undefined
  let ctx: AudioContext | undefined
  let next = 0
  let closed = false
  let started = false
  let muted = initiallyMuted
  let timeout: ReturnType<typeof setTimeout> | undefined
  let lastPacket = 0
  let stalled = false
  function watch() {
    if (closed || timeout !== undefined) return
    lastPacket = performance.now()
    function check() {
      if (closed) return
      const wait = 4000 - (performance.now() - lastPacket)
      if (wait > 0) timeout = setTimeout(check, wait)
      else {
        timeout = undefined
        stalled = true
        started = false
        state('音频暂时中断')
      }
    }
    timeout = setTimeout(check, 4000)
  }
  function close() {
    if (closed) return
    closed = true
    clearTimeout(timeout)
    source.error(Error('音频已关闭'))
    if (decoder && decoder.state !== 'closed') decoder.close()
    if (ctx && ctx.state !== 'closed') void ctx.close()
  }
  function unavailable() {
    if (!closed) state('音频不可用')
    close()
  }
  function output(frame: AudioData) {
    try {
      if (!ctx || closed || muted || ctx.state !== 'running') return
      // Keep the audio clock continuous. Discard excess backlog after a suspended tab.
      if (next > ctx.currentTime + 0.25) return
      const buffer = ctx.createBuffer(frame.numberOfChannels, frame.numberOfFrames, frame.sampleRate)
      for (let i = 0; i < frame.numberOfChannels; i++)
        frame.copyTo(buffer.getChannelData(i), { planeIndex: i, format: 'f32-planar' })
      const node = ctx.createBufferSource()
      node.buffer = buffer
      node.connect(ctx.destination)
      if (next < ctx.currentTime) next = ctx.currentTime + 0.045
      node.start(next)
      next += buffer.duration
      if (!started) {
        state('音频播放中')
        started = true
      }
    } catch {
      unavailable()
    } finally {
      frame.close()
    }
  }
  async function decode() {
    const metadata = await protocol.parseAudioStreamMetadata(
      input.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, c) {
            c.enqueue(chunk)
            port.postMessage('audioAck')
          }
        })
      )
    )
    if (closed) return
    if (metadata.type !== 'success') return unavailable()
    ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
    if (muted) state('已静音')
    else if (ctx.state === 'suspended') state('点击播放声音')
    decoder = new AudioDecoder({ output, error: unavailable })
    const aac = metadata.codec.optionValue === 'aac'
    if (!aac) decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 })
    await metadata.stream.pipeThrough(protocol.createMediaStreamTransformer()).pipeTo(
      new WritableStream({
        write(packet) {
          if (!closed && packet.type === 'data' && packet.data.length) {
            lastPacket = performance.now()
            if (stalled) {
              stalled = false
              if (muted) state('已静音')
              else if (ctx?.state === 'suspended') state('点击播放声音')
              watch()
            }
          }
          if (!closed && aac && packet.type === 'configuration')
            decoder!.configure({
              codec: 'mp4a.40.2',
              sampleRate: 48000,
              numberOfChannels: 2,
              description: packet.data
            })
          if (
            packet.type === 'data' &&
            packet.data.length &&
            !closed &&
            !muted &&
            decoder!.decodeQueueSize < 12
          )
            decoder!.decode(
              new EncodedAudioChunk({ type: 'key', timestamp: Number(packet.pts), data: packet.data })
            )
        }
      })
    )
  }
  void decode().catch(unavailable)
  return {
    push(chunk: Uint8Array) {
      if (closed) port.postMessage('audioAck')
      else source.enqueue(chunk)
    },
    toggle() {
      if (!ctx || closed) return
      if (!muted && ctx.state === 'running') {
        muted = true
        state('已静音')
        void ctx.suspend().catch(unavailable)
      } else {
        muted = false
        void ctx.resume().then(() => {
          if (!closed && !muted) state('音频播放中')
        }, unavailable)
      }
    },
    watch,
    unavailable,
    close
  }
}
