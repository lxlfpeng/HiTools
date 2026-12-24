import type { LogcatEntry } from '../../shared/adb'

// logcat -B emits one logger_entry per Android event, including multiline messages.
// USB reads can split a header or a UTF-8 character, or contain many entries at once.
export function logcatDecoder() {
  let pending: Buffer = Buffer.alloc(0)
  return (chunk: Buffer) => {
    const data = pending.length ? Buffer.concat([pending, chunk]) : chunk
    const entries: LogcatEntry[] = []
    let pos = 0
    while (pos + 4 <= data.length) {
      const length = data.readUInt16LE(pos)
      const header = data.readUInt16LE(pos + 2) || 20 // v1 uses padding here.
      if (header < 20 || header > 128 || length < 2) throw Error('设备返回了无效的 Logcat 记录')
      const start = pos + header
      const end = start + length
      if (end > data.length) break
      const payload = data.subarray(start, end)
      const separator = payload.indexOf(0, 1)
      const level = '  VDIWEF'[payload[0]]
      if (separator > 0 && level && level !== ' ') {
        const seconds = data.readUInt32LE(pos + 12)
        const nanos = data.readUInt32LE(pos + 16)
        const uid = header >= 28 ? data.readUInt32LE(pos + 24) : 0xffffffff
        entries.push({
          uid: uid === 0xffffffff ? undefined : String(uid),
          seconds,
          nanos,
          pid: String(data.readUInt32LE(pos + 4)),
          tid: String(data.readUInt32LE(pos + 8)),
          level,
          tag: payload.toString('utf8', 1, separator),
          message: payload.toString('utf8', separator + 1, payload.at(-1) === 0 ? length - 1 : length)
        })
      }
      pos = end
    }
    pending = data.subarray(pos)
    return entries
  }
}
