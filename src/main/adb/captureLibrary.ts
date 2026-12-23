import { app, dialog, shell, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, unlinkSync, writeFileSync, type Stats } from 'node:fs'
import { mkdir, open, stat } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import type { CaptureItem, Recording } from '../../shared/adb'
import { atomicWrite } from '../atomic'

type Entry = {
  clip: CaptureItem
  temporary?: string
  image?: Buffer
  exported?: { path: string; version: string }
  saving?: boolean
  stop: Set<() => void>
}

const entries = new Map<string, Entry>()
const indexFile = () => join(app.getPath('userData'), 'capture-history.json')
const urlFor = () => 'hitools-media://recording/' + randomUUID()
const version = (s: Stats) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('/')
let loaded = false

// Only explicit exports survive window close. Never reuse the old preview URL or
// accept a path from the renderer for reading, revealing or removing a capture.
function load() {
  if (loaded) return
  loaded = true
  try {
    const rows = JSON.parse(readFileSync(indexFile(), 'utf8'))
    if (!Array.isArray(rows)) return
    for (const row of rows.slice(-100)) {
      const c = row?.clip
      if (
        !c ||
        !['video', 'image'].includes(c.kind) ||
        typeof c.serial !== 'string' ||
        !Number.isSafeInteger(c.createdAt) ||
        !Number.isSafeInteger(c.size) ||
        c.size <= 0 ||
        typeof row.path !== 'string' ||
        !isAbsolute(row.path) ||
        typeof row.version !== 'string'
      )
        continue
      const url = urlFor()
      const clip = { ...c, url, saved: true, sessionId: undefined, fileName: basename(row.path) }
      entries.set(url, { clip, exported: { path: row.path, version: row.version }, stop: new Set() })
    }
  } catch {
    // No saved history yet, or damaged metadata. Leave exported files alone.
  }
}

function persist() {
  const rows = Array.from(entries.values()).flatMap(({ clip, exported }) =>
    exported ? [{ ...exported, clip: { ...clip, url: undefined, sessionId: undefined } }] : []
  )
  const path = indexFile()
  const temp = path + '.' + randomUUID()
  try {
    writeFileSync(temp, JSON.stringify(rows.slice(-100)), { flag: 'wx', mode: 0o600 })
    renameSync(temp, path)
  } catch {
    try {
      unlinkSync(temp)
    } catch {
      /* No staging file. */
    }
    throw Error('无法更新本地记录索引，请检查配置目录权限。')
  }
}

export function captureHistory() {
  load()
  return Array.from(entries.values(), (e) => e.clip)
}
export function recordings() {
  return captureHistory().filter((c): c is Recording => c.kind === 'video')
}
export function savingCapture() {
  return Array.from(entries.values()).some((e) => e.saving)
}
export function temporaryVideos() {
  return Array.from(entries.values()).filter((e) => e.temporary).length
}
export function captureEntry(url: string) {
  return entries.get(url)
}
function requireEntry(serial: string, url: string) {
  const item = entries.get(url)
  if (!item || item.clip.serial !== serial) throw Error('记录已失效')
  return item
}
export function retainRecording(path: string, data: Omit<Recording, 'kind' | 'createdAt' | 'saved' | 'url'>) {
  load()
  const clip: Recording = { ...data, kind: 'video', createdAt: Date.now(), url: urlFor(), saved: false }
  entries.set(clip.url, { clip, temporary: path, stop: new Set() })
  return clip
}
function dimensions(bytes: Buffer) {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), size: bytes.length }
}
export function retainScreenshot(serial: string, bytes: Buffer) {
  load()
  const clip: CaptureItem = {
    kind: 'image',
    serial,
    createdAt: Date.now(),
    url: urlFor(),
    saved: false,
    ...dimensions(bytes)
  }
  // Bound memory for unsaved previews independently of the video transfer limit.
  const images = Array.from(entries.values()).filter((e) => e.image && !e.saving)
  let total = images.reduce((sum, e) => sum + e.clip.size, bytes.length)
  while (images.length && (total > 96 * 1024 * 1024 || images.length >= 30)) {
    const old = images.shift()!
    total -= old.clip.size
    remove(old)
  }
  entries.set(clip.url, { clip, image: bytes, stop: new Set() })
  return clip.url
}
// The exported path is never an unlink target.
function releaseTemporary(entry: Entry) {
  if (!entry.temporary) return
  try {
    unlinkSync(entry.temporary)
    entry.temporary = undefined
  } catch {
    // A player may still hold an open file on Windows.
  }
}
function remove(entry: Entry) {
  entries.delete(entry.clip.url)
  for (const stop of entry.stop) stop()
  releaseTemporary(entry)
}
export function closeCaptures(url?: string, serial?: string, closing = false) {
  if (closing) {
    for (const item of entries.values()) remove(item)
    loaded = false
    return
  }
  if (!url) return
  const item = entries.get(url)
  if (!item || (serial !== undefined && item.clip.serial !== serial)) return
  if (item.saving) throw Error('文件正在保存')
  remove(item)
  if (item.exported) persist()
}
const changed = '文件已移动、删除或被修改'
export async function revealCapture(serial: string, url: string) {
  const file = requireEntry(serial, url).exported
  if (!file) throw Error('文件尚未保存')
  const info = await stat(file.path).catch(() => undefined)
  if (!info || version(info) !== file.version) throw Error(changed)
  shell.showItemInFolder(file.path)
}
export async function openCapture(entry: Entry) {
  const path = entry.temporary ?? entry.exported?.path
  if (!path) throw Error(changed)
  const file = await open(path, 'r')
  try {
    const info = await file.stat()
    if (
      !info.isFile() ||
      info.size !== entry.clip.size ||
      (!entry.temporary && version(info) !== entry.exported?.version)
    )
      throw Error(changed)
    return file
  } catch (error) {
    await file.close()
    throw error
  }
}
async function chooseFile(win: BrowserWindow, image: boolean) {
  const extension = image ? 'png' : 'mp4'
  const directory = join(app.getPath('pictures'), 'HiTools')
  const now = new Date()
  const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 23)
    .replace('T', '-')
    .replace(/[:.]/g, '')
  const name = 'HiTools-' + stamp + '.' + extension
  const defaultPath = await mkdir(directory, { recursive: true }).then(
    () => join(directory, name),
    () => name
  )
  const pick = await dialog.showSaveDialog(win, {
    title: image ? '保存截图' : '保存录屏',
    defaultPath,
    filters: [{ name: extension.toUpperCase(), extensions: [extension] }]
  })
  return pick.canceled ? '' : pick.filePath
}

export async function saveCapture(win: BrowserWindow, serial: string, url: string, png?: Buffer) {
  let entry = url ? requireEntry(serial, url) : undefined
  if (entry?.saving) throw Error('文件正在保存')
  if (png && (png.length < 24 || (entry && entry.clip.kind !== 'image'))) throw Error('无效的截图')
  if (!entry && !png) throw Error('记录已失效')
  const image = png || entry?.image
  const isImage = !!image || entry?.clip.kind === 'image'
  if (entry) entry.saving = true
  try {
    const path = await chooseFile(win, isImage)
    if (!path) return ''
    if (image) await atomicWrite(path, (file) => file.writeFile(image))
    else {
      const source = await openCapture(entry!)
      try {
        await atomicWrite(path, (file) => file.writeFile(source.createReadStream()))
      } finally {
        await source.close()
      }
    }
    if (!entry) {
      const clip: CaptureItem = {
        kind: 'image',
        serial,
        url: urlFor(),
        createdAt: Date.now(),
        saved: true,
        ...dimensions(image!)
      }
      entry = { clip, stop: new Set() }
      load()
      entries.set(clip.url, entry)
    }
    const info = await stat(path)
    for (const old of entries.values()) {
      if (old !== entry && old.exported?.path === path) {
        if (old.temporary) {
          old.exported = undefined
          old.clip.saved = false
          old.clip.fileName = undefined
        } else remove(old)
      }
    }
    if (image) Object.assign(entry.clip, dimensions(image))
    entry.image = undefined
    entry.clip.saved = true
    entry.clip.fileName = basename(path)
    entry.exported = { path, version: version(info) }
    persist()
    // Keep the latest video available if the next native save overwrites it.
    // Older exports play from their verified file instead of occupying recording slots.
    for (const old of entries.values()) {
      if (!isImage && old !== entry && old.exported && !old.saving && !old.stop.size) releaseTemporary(old)
    }
    return isImage ? '截图已保存' : '录屏已保存'
  } finally {
    if (entry) entry.saving = false
  }
}
