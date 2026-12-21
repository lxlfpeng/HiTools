import type { LogcatEntry, StreamKind } from '../../shared/adb'
import { logcatDecoder } from './logcat.ts'
import { createConnection } from 'node:net'
import { StringDecoder } from 'node:string_decoder'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'

export type Stream = {
  kill(): void
  write(text: string): void
  resize?(cols: number, rows: number): void
}
type Send = (data: string, ended?: boolean, entries?: LogcatEntry[]) => void

// Register the pending stream immediately so an early stop, resize or keystroke
// cannot race the asynchronous identity check (including CLI fallback).
export function verifiedStream(
  verify: () => Promise<unknown>,
  open: () => Stream,
  fail: (err: unknown) => void
): Stream {
  let stopped = false
  let child: Stream | undefined
  let pending = ''
  let size: [number, number] | undefined
  void verify()
    .then(() => {
      if (stopped) return
      child = open()
      if (size) child.resize?.(...size)
      if (pending) child.write(pending)
      pending = ''
    })
    .catch((error) => {
      if (!stopped) fail(error)
    })
  return {
    kill() {
      stopped = true
      child?.kill()
    },
    write(text) {
      if (stopped) return
      if (child) child.write(text)
      else if (pending.length + text.length <= 1048576) pending += text
      else {
        stopped = true
        fail(Error('终端输入过长'))
      }
    },
    resize(cols, rows) {
      if (child) child.resize?.(cols, rows)
      else size = [cols, rows]
    }
  }
}

export function cliStream(proc: ChildProcessWithoutNullStreams, send: Send, kind: StreamKind): Stream {
  const output = (s: string) => send(s)
  if (kind === 'logcat') {
    const decode = logcatDecoder()
    proc.stdout.on('data', (chunk: Buffer) => {
      try {
        const entries = decode(chunk)
        if (entries.length) send('', false, entries)
      } catch (err) {
        proc.kill()
        send(String(err), true)
      }
    })
  } else proc.stdout.setEncoding('utf8').on('data', output)
  proc.stderr.setEncoding('utf8').on('data', output)
  proc.stdin.on('error', () => {})
  proc.once('error', (err) => send(err.message))
  proc.once('close', () => send('', true))
  return { kill: () => proc.kill(), write: (text) => proc.stdin.write(text) }
}

function request(service: string) {
  const size = Buffer.byteLength(service).toString(16).padStart(4, '0')
  return size + service
}
function packet(type: number, data: Buffer) {
  const header = Buffer.alloc(5)
  header[0] = type
  header.writeUInt32LE(data.length, 1)
  return Buffer.concat([header, data])
}

// ADB shell v2 carries window size separately from stdin. Never insert stty
// commands into the user's shell or replay a command after a session starts.
export function deviceShell(
  serial: string,
  send: Send,
  fallback: () => Stream,
  transportId?: string
): Stream {
  const socket = createConnection({ host: '127.0.0.1', port: 5037 })
  let phase: 'transport' | 'shell' | 'ready' | 'closed' = 'transport'
  let alternate: Stream | undefined
  let buffered = Buffer.alloc(0)
  let pending = ''
  let size = ''
  const decoder = new StringDecoder('utf8')
  function end() {
    if (phase === 'closed') return
    const ready = phase === 'ready'
    phase = 'closed'
    socket.destroy()
    if (ready) send(decoder.end(), true)
    else {
      alternate = fallback()
      if (pending) alternate.write(pending)
    }
  }
  function input(text: string) {
    const data = Buffer.from(text)
    for (let i = 0; i < data.length; i += 16384) socket.write(packet(0, data.subarray(i, i + 16384)))
  }
  socket.setTimeout(3000, end)
  socket.once('error', end).once('close', end)
  socket.once('connect', () =>
    socket.write(request(transportId ? 'host:transport-id:' + transportId : 'host:transport:' + serial))
  )
  socket.on('data', (chunk) => {
    buffered = Buffer.concat([buffered, chunk])
    if (phase === 'closed') return
    if (phase !== 'ready') {
      if (buffered.length < 4) return
      if (buffered.toString('ascii', 0, 4) !== 'OKAY') return end()
      buffered = buffered.subarray(4)
      if (phase === 'transport') {
        phase = 'shell'
        socket.write(request('shell,v2,pty:'))
        return
      }
      phase = 'ready'
      socket.setTimeout(0)
      if (size) socket.write(packet(5, Buffer.from(size)))
      input(pending)
      pending = ''
    }
    while (buffered.length >= 5) {
      const type = buffered[0],
        length = buffered.readUInt32LE(1)
      if (length > 1024 * 1024) return end()
      if (buffered.length < 5 + length) return
      if (type === 3) return end()
      if (type === 1 || type === 2) send(decoder.write(buffered.subarray(5, 5 + length)))
      buffered = buffered.subarray(5 + length)
    }
  })
  return {
    kill() {
      phase = 'closed'
      socket.destroy()
      alternate?.kill()
    },
    write(text) {
      if (alternate) alternate.write(text)
      else if (phase === 'ready') input(text)
      else if (phase !== 'closed' && pending.length + text.length <= 1048576) pending += text
    },
    resize(cols, rows) {
      size = rows + 'x' + cols + ',0x0\0'
      if (phase === 'ready') socket.write(packet(5, Buffer.from(size)))
    }
  }
}
