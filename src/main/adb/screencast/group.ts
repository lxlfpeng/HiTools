import {
  heldInputs,
  decodeActions,
  encodeActions,
  maxDuration,
  maxEvents,
  navKeys,
  type RecordedInput
} from './actions.ts'
import { randomUUID } from 'node:crypto'
import type { CastCommand, CastTools } from '../../../shared/screencast'

const landscape = (width: number, height: number) => width > height

// scrcpy 3.3.4 uses big-endian coordinates and screen size inside touch and scroll packets.
// Only navigation keys are eligible. Never retain text, power, keyboard or clipboard messages.
export function remap(bytes: Uint8Array, width: number, height: number) {
  const copy = Uint8Array.from(bytes)
  const view = new DataView(copy.buffer)
  if (copy[0] === 0 && copy.length === 14 && copy[1] <= 1 && navKeys.includes(view.getUint32(2))) return copy
  const offset =
    copy[0] === 2 && copy.length === 32 && copy[1] <= 2 ? 10 : copy[0] === 3 && copy.length === 21 ? 1 : 0
  if (!offset) return null
  const w = view.getUint16(offset + 8),
    h = view.getUint16(offset + 10)
  const x = view.getUint32(offset),
    y = view.getUint32(offset + 4)
  if (x >= w || y >= h || landscape(width, height) !== landscape(w, h)) return null
  view.setUint32(offset, Math.floor((x * width) / w))
  view.setUint32(offset + 4, Math.floor((y * height) / h))
  view.setUint16(offset + 8, width)
  view.setUint16(offset + 10, height)
  return copy
}

type Peer = {
  id: string
  name: string
  width: number
  height: number
  mode: CastTools['mode']
  partners: Peer[]
  publish: () => void
  stop: () => void
  deliver: (bytes: Uint8Array) => void
  release: () => void
}

export function groupControls() {
  const peers = new Set<Peer>()
  function update() {
    for (const peer of peers) peer.publish()
  }
  function join(name: string, write: (bytes: Uint8Array) => void, notify: (state: CastTools) => void) {
    let timer: ReturnType<typeof setTimeout> | undefined
    let events: RecordedInput[] = []
    let started = 0
    const held = heldInputs()
    const captured = heldInputs()
    function candidates() {
      return [...peers].filter(
        (p) =>
          p !== self &&
          p.width &&
          p.mode === 'idle' &&
          landscape(p.width, p.height) === landscape(self.width, self.height)
      )
    }
    function publish() {
      notify({
        mode: self.mode,
        count: events.length,
        duration: Math.round(events.at(-1)?.at ?? 0),
        peers: candidates().map(({ id, name }) => ({ id, name })),
        partners: self.partners.map((p) => p.name)
      })
    }
    function deliver(bytes: Uint8Array) {
      const b = remap(bytes, self.width, self.height)
      if (!b) return
      if (held.track(b)) write(b)
    }
    function release() {
      for (const up of held.release()) write(up)
    }
    function stop() {
      if (self.mode === 'follow') return self.partners[0].stop()
      clearTimeout(timer)
      if (self.mode === 'record') {
        const at = Math.min(maxDuration, performance.now() - started)
        for (const bytes of captured.release()) events.push({ at, bytes })
      }
      const partners = self.partners
      self.mode = 'idle'
      self.partners = []
      for (const target of partners) {
        target.mode = 'idle'
        target.partners = []
        target.release()
      }
      release()
      update()
    }
    function replay(index: number) {
      if (self.mode !== 'play') return
      const event = events[index]
      if (!event) return stop()
      const remaining = started + event.at - performance.now()
      if (remaining > 1) {
        timer = setTimeout(() => replay(index), remaining)
        return
      }
      deliver(event.bytes)
      timer = setTimeout(() => replay(index + 1), 0)
    }
    function command(cmd: CastCommand) {
      if (!self.width || !peers.has(self)) return
      if (cmd.action === 'stop') return stop()
      if (self.mode !== 'idle') return
      switch (cmd.action) {
        case 'sync': {
          if (!Array.isArray(cmd.ids) || !cmd.ids.length) return
          const targets = candidates().filter((p) => cmd.ids.includes(p.id))
          if (targets.length !== cmd.ids.length) return publish()
          self.mode = 'sync'
          self.partners = targets
          for (const p of targets) {
            p.mode = 'follow'
            p.partners = [self]
          }
          break
        }
        case 'clear':
          events = []
          break
        case 'record':
          if (events.length) return
          self.mode = 'record'
          timer = setTimeout(stop, maxDuration)
          break
        case 'play':
          if (!events.length) return
          self.mode = 'play'
          started = performance.now()
          replay(0)
          break
      }
      update()
    }
    const self: Peer = {
      id: randomUUID(),
      name,
      width: 0,
      height: 0,
      mode: 'idle',
      partners: [],
      publish,
      deliver,
      release,
      stop
    }
    peers.add(self)
    return {
      command,
      exportActions() {
        if (!peers.has(self) || self.mode !== 'idle' || !events.length) throw Error('请先停止记录')
        const json = encodeActions(events, self.width, self.height)
        decodeActions(json, self.width, self.height)
        return json
      },
      importActions(text: string) {
        if (!peers.has(self) || self.mode !== 'idle' || !self.width || events.length)
          throw Error('请先清空当前操作记录')
        events = decodeActions(text, self.width, self.height)
        publish()
      },
      resize(width: number, height: number) {
        if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 65535)) return
        if (width === self.width && height === self.height) return
        if (self.width) {
          stop()
          events = []
        }
        self.width = width
        self.height = height
        update()
      },
      input(bytes: Uint8Array) {
        if (self.mode === 'play' || self.mode === 'follow') return false
        if (self.mode === 'sync') for (const p of self.partners) p.deliver(bytes)
        if (self.mode === 'record') {
          const b = remap(bytes, self.width, self.height)
          if (b && captured.track(b)) {
            const now = performance.now()
            if (!events.length) started = now
            events.push({ at: Math.min(maxDuration, now - started), bytes: b })
            if (events.length >= maxEvents - 4) stop()
            else if (events.length === 1 || events.length % 30 === 0) publish()
          }
        }
        return true
      },
      close() {
        if (peers.delete(self)) stop()
        events = []
      }
    }
  }
  return { join }
}
