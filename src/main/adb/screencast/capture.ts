import type { FileHandle } from 'node:fs/promises'
import { h264ParseConfiguration } from '@yume-chan/scrcpy'
import {
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  StreamTarget
} from 'mediabunny'

type Packet = { config: boolean; key: boolean; pts: number; data: Buffer }

// scrcpy 3.3.4 sends a one-time stream header, then flags + microsecond PTS + size.
// Socket chunks can split any of these fields, or contain multiple complete packets.
function packets(video: boolean, receive: (p: Packet) => void, fail: () => void, active = () => true) {
  let header = true
  let part = Buffer.alloc(video ? 76 : 4)
  let used = 0
  let flags: bigint | undefined
  let failed = false
  let skip = 0
  return (chunk: Buffer) => {
    if (failed) return
    let offset = 0
    while (offset < chunk.length) {
      if (skip) {
        const n = Math.min(skip, chunk.length - offset)
        skip -= n
        offset += n
        continue
      }
      const n = chunk.copy(part, used, offset)
      offset += n
      used += n
      if (used < part.length) return
      used = 0
      if (header) {
        header = false
        if (part.readUInt32BE(video ? 64 : 0) !== (video ? 0x68323634 : 0x00616163)) {
          failed = true
          return fail()
        }
      } else if (flags === undefined) {
        flags = part.readBigUInt64BE()
        const length = part.readUInt32BE(8)
        if (!length || length > (video ? 16 * 1024 * 1024 : 65536)) {
          failed = true
          return fail()
        }
        // Between recordings only follow packet boundaries, without copying H.264 frames.
        if (!active()) {
          skip = length
          flags = undefined
          continue
        }
        part = Buffer.allocUnsafe(length)
        continue
      } else {
        receive({
          config: !!(flags >> 63n),
          key: !!(flags & (1n << 62n)),
          pts: Number(flags & ((1n << 62n) - 1n)),
          data: part
        })
        flags = undefined
      }
      part = Buffer.allocUnsafe(12)
    }
  }
}

const audioTimeoutMs = 2000
const maxAudioLagUs = 750000
const maxPendingBytes = 32 * 1024 * 1024
const misaligned = '音视频起点无法对齐，请重新录制'
const incomplete = '录屏结尾音频不完整'
const interrupted = '音频中断，录屏已提前结束'
const unavailable = '音频不可用，请检查设备音频支持或关闭「录制设备声音」后重试'

export function castCapture(
  offsetMs = 0,
  requestKeyframe?: () => void,
  audioState?: (state: 'ready' | 'stalled' | 'unavailable') => void
) {
  let aac: Buffer | undefined
  let audioFailed = false
  let ended = ''
  let job: ReturnType<typeof mux> | undefined
  function audioEnd() {
    if (audioFailed || ended) return
    audioFailed = true
    if (job?.withAudio) job.stop(unavailable)
    audioState?.('unavailable')
  }
  function end(reason = '投屏已断开') {
    ended = reason
    job?.stop(reason)
  }
  return {
    audio: packets(
      false,
      (p) => {
        if (audioFailed) return
        if (p.config) aac = p.data
        else {
          if (aac) audioState?.('ready')
          if (job?.withAudio) job.audio(p)
        }
      },
      audioEnd
    ),
    video: packets(
      true,
      (p) => job?.video(p),
      () => end('视频格式异常，请重新连接'),
      () => !!job
    ),
    audioEnd,
    end,
    start(file: FileHandle, ready: () => void, withAudio = true) {
      if (ended) throw Error(ended)
      if (withAudio && (!aac || audioFailed)) throw Error(unavailable)
      if (job) throw Error('此设备已在录屏')
      const current = mux(file, withAudio ? aac : undefined, ready, offsetMs * 1000, requestKeyframe, () => {
        if (!audioFailed && !ended) audioState?.('stalled')
      })
      job = current
      requestKeyframe?.()
      return {
        stop: (cancel = false) => (cancel ? current.stop() : current.drain()),
        done: current.done.finally(() => {
          job = undefined
        })
      }
    }
  }
}

function mux(
  file: FileHandle,
  aac: Buffer | undefined,
  ready: () => void,
  offsetUs: number,
  requestKeyframe?: () => void,
  stalled?: () => void
) {
  const target = new StreamTarget(
    new WritableStream({
      async write({ data, position }) {
        let offset = 0
        while (offset < data.length) {
          const { bytesWritten } = await file.write(data, offset, data.length - offset, position + offset)
          if (!bytesWritten) throw Error('写入录屏失败')
          offset += bytesWritten
        }
      }
    }),
    { chunked: true, chunkSize: 1024 * 1024 }
  )
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target })
  const video = new EncodedVideoPacketSource('avc')
  const audio = new EncodedAudioPacketSource('aac')
  output.addVideoTrack(video)
  if (aac) output.addAudioTrack(audio)
  let config: Buffer | undefined
  // The audio socket may deliver samples for the new keyframe before the video socket does.
  const early: Packet[] = []
  // Do not commit video to MP4 until we know the first AAC timestamp.
  const preRoll: { frame: Packet; end: number }[] = []
  let preRollBytes = 0
  let retried = false
  let last: Packet | undefined
  let lastArrival = 0
  let codec = ''
  let origin: number | undefined
  let width = 0,
    height = 0,
    audioEnd = 0,
    pending = 0
  let started = false,
    stopped = false
  let error: unknown
  let finish!: (reason: string) => void
  const ending = new Promise<string>((resolve) => {
    finish = resolve
  })
  const deadline = setTimeout(() => stop(retried ? misaligned : '未收到完整音视频，请检查设备后重试'), 8000)
  let timer: NodeJS.Timeout | undefined
  let audioDeadline: NodeJS.Timeout | undefined
  let lastAudioPts: number | undefined
  let drainUntil: number | undefined
  let drainTimeout: NodeJS.Timeout | undefined
  // Freeze video at the stop request. With negative offsets the AAC packets
  // matching that frame can still be in the encoder or on the audio socket.
  function drain() {
    if (stopped || drainUntil !== undefined) return
    if (!aac || !started || !last || lastAudioPts === undefined || last.pts - lastAudioPts > maxAudioLagUs)
      return stop()
    const timestamp = (last.pts - origin!) / 1e6
    drainUntil = timestamp + 1 / 60
    if (audioEnd >= drainUntil) return stop()
    const waitMs = Math.min(650, 100 + (drainUntil - audioEnd) * 1000)
    drainTimeout = setTimeout(() => stop(audioEnd < timestamp ? incomplete : ''), waitMs)
  }
  function stop(reason = '') {
    if (stopped) return
    stopped = true
    // Static displays may stop producing frames. Freeze duration before disk writes drain.
    if (!aac && last) audioEnd = (last.pts - origin!) / 1e6 + (performance.now() - lastArrival) / 1000
    clearTimeout(deadline)
    clearTimeout(timer)
    clearTimeout(drainTimeout)
    clearTimeout(audioDeadline)
    if (started && reason === unavailable) reason = interrupted
    // Compare source clocks before applying the user's A/V offset. A static
    // display can legitimately send no new video while AAC keeps advancing.
    if (!reason && last && lastAudioPts !== undefined && last.pts - lastAudioPts > maxAudioLagUs)
      reason = interrupted
    if (reason === interrupted) stalled?.()
    finish(reason)
  }
  function fail(e: unknown) {
    error = e
    stop()
  }
  let writes = output.start().catch(fail)
  function enqueue(size: number, write: () => Promise<void>) {
    pending += size
    if (pending > maxPendingBytes) return stop('磁盘写入过慢，录屏已提前结束')
    writes = writes
      .then(async () => {
        if (!error) await write()
        pending -= size
      })
      .catch(fail)
  }
  function writeFrame(frame: Packet, end: number) {
    const first = frame.pts === origin
    const timestamp = (frame.pts - origin!) / 1e6
    const duration = Math.max(0.001, end - timestamp)
    const data = first ? Buffer.concat([config!, frame.data]) : frame.data
    return video.add(
      new EncodedPacket(data, frame.key ? 'key' : 'delta', timestamp, duration),
      first
        ? {
            decoderConfig: {
              codec,
              codedWidth: width,
              codedHeight: height
            }
          }
        : undefined
    )
  }
  function begin() {
    started = true
    clearTimeout(deadline)
    timer = setTimeout(drain, 180000)
    if (aac) audioDeadline = setTimeout(() => stop(interrupted), audioTimeoutMs)
    ready()
  }
  function addAudio(p: Packet) {
    if (origin === undefined) {
      if (early.length === 32) early.shift()
      early.push(p)
      return
    }
    // Keep the video clock fixed. Discard pre-roll and AAC packets shifted before the first frame.
    // Use the same offset for every packet, including samples queued before the keyframe.
    const shifted = p.pts - origin + offsetUs
    if (p.pts < origin || shifted < 0) return
    if (!started && p.pts - origin > maxAudioLagUs) {
      // Use device time, before the user offset. Keep the original startup deadline.
      if (retried) return stop(misaligned)
      retried = true
      preRoll.length = 0
      preRollBytes = 0
      origin = undefined
      last = undefined
      config = undefined
      requestKeyframe?.()
      return
    }
    if (lastAudioPts !== undefined) {
      if (p.pts <= lastAudioPts) return
      if (p.pts - lastAudioPts > audioTimeoutMs * 1000) return stop(interrupted)
    }
    const time = shifted / 1e6
    if (drainUntil !== undefined && time >= drainUntil)
      return stop(audioEnd < (last!.pts - origin) / 1e6 ? incomplete : '')
    lastAudioPts = p.pts
    if (time > 185) return stop('音频时间戳异常')
    const first = !started
    if (first) {
      for (const { frame, end } of preRoll) enqueue(frame.data.length, () => writeFrame(frame, end))
      preRoll.length = 0
      preRollBytes = 0
    }
    audioEnd = time + 1024 / 48000
    enqueue(p.data.length, () =>
      audio.add(
        new EncodedPacket(p.data, 'key', time, 1024 / 48000),
        first
          ? {
              decoderConfig: { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, description: aac }
            }
          : undefined
      )
    )
    if (first) begin()
    else audioDeadline?.refresh()
    if (drainUntil !== undefined && audioEnd >= drainUntil) stop()
  }
  const done = ending.then(async (reason) => {
    await writes
    try {
      if (error) throw error
      if (!started || !last) throw Error(reason || '录制时间过短，请重新录制')
      // A static Android display may only send one frame. Hold it through the final AAC sample.
      await writeFrame(last, audioEnd)
      await output.finalize()
      return { width, height, reason }
    } catch (e) {
      await output.cancel().catch(() => {})
      throw e
    }
  })
  return {
    done,
    withAudio: !!aac,
    stop,
    drain,
    audio(p: Packet) {
      if (!stopped) addAudio(p)
    },
    video(p: Packet) {
      if (stopped || drainUntil !== undefined) return
      if (p.config) {
        if (last && !config!.equals(p.data)) return stop('画面尺寸已变化，录屏已提前结束')
        config = p.data
        return
      }
      if (!config) return
      if (origin === undefined) {
        if (!p.key) return
        try {
          const info = h264ParseConfiguration(config)
          codec = 'avc1.' + Buffer.from(info.sequenceParameterSet.subarray(1, 4)).toString('hex')
          width = info.croppedWidth
          height = info.croppedHeight
        } catch {
          return stop('无法读取视频尺寸')
        }
        origin = p.pts
        for (const audio of early.splice(0)) if (!stopped) addAudio(audio)
        if (origin === undefined || stopped) return
      }
      if (last) {
        if (p.pts <= last.pts) return
        const previous = last
        const time = (p.pts - origin) / 1e6
        if (time > 185) return stop('视频时间戳异常')
        if (!started) {
          preRollBytes += previous.data.length
          if (preRollBytes > maxPendingBytes) return stop(misaligned)
          preRoll.push({ frame: previous, end: time })
        } else enqueue(previous.data.length, () => writeFrame(previous, time))
      }
      last = p
      if (!aac) {
        lastArrival = performance.now()
        if (!started) begin()
      }
    }
  }
}
