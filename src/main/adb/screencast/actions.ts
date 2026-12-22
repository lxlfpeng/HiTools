export type RecordedInput = { at: number; bytes: Uint8Array }
export const maxEvents = 20000
export const maxDuration = 180000
export const maxFileBytes = 2 * 1024 * 1024
const gestures = ['down', 'up', 'move']
export const navKeys = [3, 4, 187]

// Persist actions in screen coordinates, without the transport header, key modifiers or device identity.
export function encodeActions(inputs: RecordedInput[], width: number, height: number) {
  const events = inputs.map(({ at, bytes: b }) => {
    const time = Math.round(at)
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
    if (b[0] === 0) return [time, b[1] ? 'keyUp' : 'keyDown', v.getUint32(2)]
    if (b[0] === 3) return [time, 'scroll', v.getUint32(1), v.getUint32(5), v.getInt16(13), v.getInt16(15)]
    return [time, gestures[b[1]], v.getUint32(10), v.getUint32(14)]
  })
  return JSON.stringify({ format: 'hitools-actions', version: 1, width, height, events })
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('操作文件无效或包含不支持的动作')
}
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}
export function decodeActions(text: string, width: number, height: number): RecordedInput[] {
  check(text.length <= maxFileBytes)
  let file
  try {
    file = JSON.parse(text)
  } catch {
    throw Error('操作文件不是有效的 JSON')
  }
  check(file?.format === 'hitools-actions' && file.version === 1)
  const { width: w, height: h, events } = file
  check(
    integer(w, 1, 65535) &&
      integer(h, 1, 65535) &&
      Array.isArray(events) &&
      events.length &&
      events.length <= maxEvents
  )
  if (w > h !== width > height) throw Error('请将设备旋转至与操作记录相同的方向后重试')
  let previous = 0
  let touching = false
  const pressed = new Set<number>()
  const result = events.map((row, index) => {
    check(Array.isArray(row))
    const [at, type, x, y, dx, dy] = row
    check(integer(at, previous, maxDuration) && (index !== 0 || at === 0))
    previous = at
    // Construct only known scrcpy input packets, never write file bytes directly to the socket.
    if (type === 'keyDown' || type === 'keyUp') {
      const up = type === 'keyUp'
      check(row.length === 3 && navKeys.includes(x) && pressed.has(x) === up)
      if (up) pressed.delete(x)
      else pressed.add(x)
      const bytes = new Uint8Array(14)
      bytes[1] = Number(up)
      bytes[5] = x
      return { at, bytes }
    }
    check(integer(x, 0, w - 1) && integer(y, 0, h - 1))
    const wheel = type === 'scroll'
    const offset = wheel ? 1 : 10
    const bytes = new Uint8Array(wheel ? 21 : 32)
    const view = new DataView(bytes.buffer)
    bytes[0] = wheel ? 3 : 2
    view.setUint32(offset, Math.floor((x * width) / w))
    view.setUint32(offset + 4, Math.floor((y * height) / h))
    view.setUint16(offset + 8, width)
    view.setUint16(offset + 10, height)
    if (wheel) {
      check(row.length === 6 && integer(dx, -32768, 32767) && integer(dy, -32768, 32767))
      view.setInt16(13, dx)
      view.setInt16(15, dy)
    } else {
      const motion = gestures.indexOf(type)
      check(row.length === 4 && motion >= 0 && touching === (motion !== 0))
      touching = motion !== 1
      bytes[1] = motion
      bytes[9] = 1
      view.setUint16(22, touching ? 65535 : 0)
      view.setUint32(24, motion === 2 ? 0 : 1)
      view.setUint32(28, touching ? 1 : 0)
    }
    return { at, bytes }
  })
  check(!touching && !pressed.size)
  return result
}

// A drag or key press can outlive the renderer that sent it. Keep just the pending releases.
export function heldInputs() {
  const held = new Map<number, Uint8Array>()
  return {
    track(b: Uint8Array) {
      const touch = b[0] === 2 && b.length === 32
      if (!touch && !(b[0] === 0 && b.length === 14)) return true
      const key = touch ? -1 : new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(2)
      if (b[1] === 1) return held.delete(key)
      const wasDown = held.has(key)
      if (b[1] === 2 && !wasDown) return false
      if (!wasDown && held.size >= 32) return false
      held.set(key, b)
      return !wasDown || b[1] === 2
    },
    release() {
      const packets = [...held].map(([key, b]) => {
        const up = Uint8Array.from(b)
        up[1] = 1
        if (key === -1) {
          up.fill(0, 22)
          up[27] = 1
        } else up.fill(0, 6)
        return up
      })
      held.clear()
      return packets
    }
  }
}
