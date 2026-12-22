// Each phase starts after the previous one succeeds. The renderer only guards
// against a missing IPC result, after all three budgets have elapsed.
export const castStartupMs = { prepare: 30000, connection: 18000, firstFrame: 22000 }
export const castWatchdogMs =
  castStartupMs.prepare + castStartupMs.connection + castStartupMs.firstFrame + 5000

export const server = {
  version: '3.3.4',
  sha256: '8588238c9a5a00aa542906b6ec7e6d5541d9ffb9b5d0f6e1bc0e365e2303079e'
}
// Different Android emulators can expose the same generic ro.serialno and reuse ADB ports.
export function stableCastIdentity(serial: string, hardware: string) {
  return (
    !!hardware && hardware !== 'unknown' && !/^emulator-\d+$/.test(serial) && !/^EMULATOR/i.test(hardware)
  )
}
export const choices = {
  size: [720, 1080, 1280, 1920, 0],
  bitrate: [2, 4, 6, 8, 12, 16, 24, 32],
  fps: [15, 24, 30, 45, 60, 90, 120]
}
export const maxAudioOffsetMs = 500
export const defaults = {
  size: 1280,
  bitrate: 6,
  fps: 60,
  audio: false,
  recordAudio: false,
  recordAudioOffsetMs: 0,
  clipboard: false,
  viewOnly: false,
  stayAwake: false
}
export type CastSettings = typeof defaults

// Live observations are per connection. Never persist a fallback as a user preference.
export type CastCapabilities = {
  sdk?: number
  recordingAudio?: 'checking' | 'ready' | 'stalled' | 'unavailable'
  viewOnly?: boolean
  reducedSize?: number
}

export function serverArgs({
  size,
  bitrate,
  fps,
  audio,
  recordAudio,
  recordAudioOffsetMs,
  clipboard,
  viewOnly,
  stayAwake
}: CastSettings) {
  if (
    typeof audio !== 'boolean' ||
    typeof recordAudio !== 'boolean' ||
    typeof clipboard !== 'boolean' ||
    typeof viewOnly !== 'boolean' ||
    typeof stayAwake !== 'boolean'
  )
    throw Error('无效的投屏开关')
  if (!Number.isInteger(recordAudioOffsetMs) || Math.abs(recordAudioOffsetMs) > maxAudioOffsetMs)
    throw Error('无效的录屏声音偏移')
  if (!choices.size.includes(size) || !choices.bitrate.includes(bitrate) || !choices.fps.includes(fps))
    throw Error('无效的投屏参数')
  return [
    'max_size=' + size,
    'video_bit_rate=' + bitrate * 1000000,
    'max_fps=' + fps,
    ...(audio || recordAudio ? ['audio_codec=' + (recordAudio ? 'aac' : 'opus')] : []),
    ...(stayAwake ? ['stay_awake=true'] : [])
  ]
}

// Match object-fit: contain, including letterboxing after rotation.
export function position(
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  videoWidth: number,
  videoHeight: number,
  x: number,
  y: number,
  drag = false
) {
  if (!videoWidth || !videoHeight || !rect.width || !rect.height) return null
  const scale = Math.min(rect.width / videoWidth, rect.height / videoHeight)
  const px = (x - rect.left - rect.width / 2) / scale + videoWidth / 2
  const py = (y - rect.top - rect.height / 2) / scale + videoHeight / 2
  if (!drag && (px < 0 || py < 0 || px >= videoWidth || py >= videoHeight)) return null
  return {
    pointerX: Math.max(0, Math.min(videoWidth - 1, Math.floor(px))),
    pointerY: Math.max(0, Math.min(videoHeight - 1, Math.floor(py))),
    videoWidth,
    videoHeight
  }
}

export type CastCommand = { action: 'record' | 'play' | 'stop' | 'clear' } | { action: 'sync'; ids: string[] }
export type CastTools = {
  mode: 'idle' | 'record' | 'play' | 'sync' | 'follow'
  count: number
  duration: number
  peers: { id: string; name: string }[]
  partners: string[]
}

export const maxTextBytes = 60000
export function textSize(text: string) {
  return new TextEncoder().encode(text).length
}
// scrcpy 3.3.4 SET_CLIPBOARD, no acknowledgement, paste flag, UTF-8 byte length.
export function isManualPaste(bytes: Uint8Array) {
  return (
    bytes.length > 14 &&
    bytes.length <= maxTextBytes + 14 &&
    bytes[0] === 9 &&
    bytes[9] === 1 &&
    bytes.subarray(1, 9).every((value) => value === 0) &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(10) === bytes.length - 14
  )
}
