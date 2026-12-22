import type { Recording } from '../../shared/adb'
import { protocol, dialog, type BrowserWindow } from 'electron'
import { atomicWrite } from '../atomic'
import { randomUUID } from 'node:crypto'
import { createReadStream, unlinkSync } from 'node:fs'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import { once } from 'node:events'
import { fileVersionFormat, quote } from './protocol'
import { sourceVersion } from './files'
import type { client } from './client'

const formats: Record<string, string> = {
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
  opus: 'audio/ogg',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  avif: 'image/avif'
}
type Lease = {
  serial: string
  path: string
  size: number
  mime: string
  stop: Set<() => void>
} & (
  | { local: true; clip: Recording; saving: boolean }
  | { local?: false; adb: ReturnType<typeof client>; version: string }
)
const leases = new Map<string, Lease>()
// A device reset only expires remote previews. Local recordings remain
// accessible until explicitly replaced/discarded or the owner closes.
export function closeMedia(url?: string, serial?: string, closing = false) {
  for (const [id, lease] of leases) {
    if (url !== undefined && url !== id) continue
    if (serial !== undefined && serial !== lease.serial) continue
    if (lease.local && !closing && (!url || lease.saving)) continue
    leases.delete(id)
    for (const cancel of lease.stop) cancel()
    if (lease.local) {
      try {
        unlinkSync(lease.path)
      } catch {
        /* Already removed. */
      }
    }
  }
}
export function recordings() {
  return Array.from(leases.values()).flatMap((item) => (item.local ? [item.clip] : []))
}
export function retainRecording(path: string, data: Omit<Recording, 'url' | 'saved' | 'selected'>) {
  const url = 'hitools-media://recording/' + randomUUID()
  const selected = !data.unverified && !recordings().some((c) => c.sessionId === data.sessionId && c.selected)
  const clip = { ...data, url, saved: false, selected }
  leases.set(url, {
    serial: data.serial,
    local: true,
    clip,
    saving: false,
    path,
    size: data.size,
    mime: 'video/mp4',
    stop: new Set()
  })
  return clip
}
export function savingRecording() {
  return Array.from(leases.values()).some((item) => item.local && item.saving)
}
export function recordingFile(serial: string, url: string) {
  const item = leases.get(url)
  if (!item?.local || item.serial !== serial) throw Error('录屏已失效')
  return item
}
// Promote exactly the candidate that passed decoding. A previous failed
// preview may still be recoverable with another player, so leave it detached.
export function replaceRecording(serial: string, previous: string, candidate: string) {
  const old = recordingFile(serial, previous)
  const next = recordingFile(serial, candidate)
  if (
    !old.clip.selected ||
    old.saving ||
    next.clip.selected ||
    next.clip.unverified ||
    old.clip.sessionId !== next.clip.sessionId
  )
    throw Error('录屏状态已变化，请在本地录屏中查看')
  next.clip.selected = true
  closeMedia(previous, serial)
}
export async function mediaUrl(
  adb: ReturnType<typeof client>,
  serial: string,
  path: string,
  listed?: string
) {
  const mime = formats[extname(path).slice(1).toLowerCase()]
  if (!mime || leases.size - recordings().length >= 12) throw Error('无法打开此预览')
  const version = await sourceVersion(adb, path, listed)
  const [mode, bytes] = version.split('\n').at(-1)!.split('|')
  const size = Number(bytes)
  if ((parseInt(mode, 16) & 0xf000) !== 0x8000 || !Number.isSafeInteger(size) || size <= 0)
    throw Error('无法读取空文件或特殊文件')
  const url = 'hitools-media://preview/' + randomUUID()
  leases.set(url, { adb, serial, path, version, size, mime, stop: new Set() })
  return url
}
// Opaque, short-lived URLs allow seeking without exposing a filesystem or an HTTP server.
export function installMedia(online: (serial: string) => boolean) {
  protocol.handle('hitools-media', async (req) => {
    const item = leases.get(req.url)
    if (!item || (!item.local && !online(item.serial)) || !['GET', 'HEAD'].includes(req.method))
      return new Response(null, { status: 404 })
    const { size, path, mime } = item
    const raw = req.headers.get('range')
    const range = raw?.match(/^bytes=(\d*)-(\d*)$/)
    const start = range && !range[1] ? Math.max(0, size - Number(range[2])) : Number(range?.[1] || 0)
    const end = Math.min(size - 1, Number(range?.[2] && range[1] ? range[2] : size - 1))
    if ((raw && !range) || start > end || !Number.isSafeInteger(start))
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } })
    const length = end - start + 1
    const headers = new Headers({
      'Content-Type': mime,
      'Content-Length': String(length),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*'
    })
    if (range) headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
    const init = { status: range ? 206 : 200, headers }
    if (item.local) {
      if (req.method === 'HEAD') return new Response(null, init)
      const stream = createReadStream(path, { start, end, signal: req.signal })
      const cancel = () => stream.destroy()
      item.stop.add(cancel)
      stream.once('close', () => item.stop.delete(cancel))
      return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, init)
    }
    const { adb } = item
    try {
      await adb.verifyTarget()
    } catch {
      closeMedia(req.url)
      return new Response(null, { status: 410 })
    }
    if (req.method === 'HEAD') {
      try {
        await sourceVersion(adb, path, item.version)
        return new Response(null, init)
      } catch {
        closeMedia(req.url)
        return new Response(null, { status: 410 })
      }
    }
    // Verify the open descriptor and read from that same descriptor. Each seek
    // takes one shell call even when the path has been replaced since the last read.
    const expected = item.version.split('\n').at(-1)!
    const cmd = await adb.fileCommand(
      path,
      `exec 3< ${quote(path)} || exit 1; ` +
        `[ "$(stat -Lc '${fileVersionFormat}' /proc/self/fd/0 <&3)" = ${quote(expected)} ] || exit 1; ` +
        `tail -c +${start + 1} <&3 | head -c ${length}`
    )
    if (!leases.has(req.url) || req.signal.aborted) return new Response(null, { status: 410 })
    const { proc, finished } = adb.streamFile(cmd)
    proc.stdin.end()
    const cancel = () => {
      proc.kill()
    }
    item.stop.add(cancel)
    req.signal.addEventListener('abort', cancel, { once: true })
    proc.stdout.on('close', () => {
      if (!proc.stdout.readableEnded) cancel()
    })
    void finished
      .catch(() => proc.stdout.destroy())
      .finally(() => {
        item.stop.delete(cancel)
        req.signal.removeEventListener('abort', cancel)
      })
    // Wait for a verified byte before committing to a successful 206 response.
    await Promise.race([once(proc.stdout, 'readable'), finished]).catch(() => {})
    if (req.signal.aborted || !leases.has(req.url)) return new Response(null, { status: 410 })
    if (!proc.stdout.readableLength) {
      closeMedia(req.url)
      return new Response(null, { status: 410 })
    }
    return new Response(Readable.toWeb(proc.stdout) as ReadableStream<Uint8Array>, init)
  })
}

export async function savePng(win: BrowserWindow, bytes: Buffer) {
  const pick = await dialog.showSaveDialog(win, {
    defaultPath: 'HiTools-' + Date.now() + '.png',
    filters: [{ name: 'PNG', extensions: ['png'] }]
  })
  if (pick.canceled) return ''
  await atomicWrite(pick.filePath, (file) => file.writeFile(bytes))
  return '截图已保存'
}
