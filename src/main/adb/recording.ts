import { command } from './recordCommand'
import { app, dialog, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, unlinkSync } from 'node:fs'
import type { castCapture } from './screencast/capture'
import { unlink, open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { atomicWrite } from '../atomic'
import type { RecordEvent, Recording, RecordSettings } from '../../shared/adb'
import type { client } from './client'
import { recordingFile, recordings, retainRecording } from './media'
import { validateRecording } from './recordVideo'

type Adb = ReturnType<typeof client>
const active = new Map<string, { id: string; stop: (cancel?: boolean) => void }>()

export function recordingInProgress() {
  return active.size > 0
}
export function stopRecording(serial?: string, id?: string, cancel = false) {
  for (const [device, job] of active) {
    if ((serial === undefined || device === serial) && (id === undefined || job.id === id)) job.stop(cancel)
  }
}

function checkCapacity(serial: string) {
  if (active.has(serial)) throw Error('此设备已在录屏')
  if (recordings().length + active.size >= 12) throw Error('请先保存并移除部分本地录屏')
}

export async function recordCast(
  win: BrowserWindow,
  adb: Adb,
  serial: string,
  id: string,
  start: ReturnType<typeof castCapture>['start'],
  withAudio: boolean,
  sessionId?: number
) {
  checkCapacity(serial)
  const local = join(app.getPath('temp'), 'hitools-' + randomUUID() + '.mp4')
  let job: ReturnType<typeof start> | undefined
  let stopped = false,
    cancelled = false,
    retained = false
  active.set(serial, {
    id,
    stop(cancel = false) {
      stopped = true
      cancelled ||= cancel
      job?.stop(cancel)
    }
  })
  function discardPartial() {
    try {
      unlinkSync(local)
    } catch {
      /* Already removed. */
    }
  }
  app.once('will-quit', discardPartial)
  try {
    const file = await open(local, 'wx', 0o600)
    let result: Awaited<ReturnType<typeof start>['done']>
    try {
      if (stopped) throw Error('已取消录屏')
      job = start(
        file,
        () => {
          if (!win.isDestroyed())
            win.webContents.send('adb:recording', { id, state: 'recording', touchesUnavailable: false })
        },
        withAudio
      )
      result = await job.done
    } finally {
      await file.close()
    }
    const { width, height, reason } = result
    const { size } = await stat(local)
    await validateRecording(local, size, withAudio)
    if (cancelled) throw Error('已取消录屏')
    const unverified = !adb.isCurrent()
    const clip = retainRecording(local, {
      width,
      height,
      size,
      serial,
      sessionId: unverified ? undefined : sessionId,
      unverified,
      audio: withAudio,
      warning: reason || undefined
    })
    retained = true
    return { clip, reason }
  } finally {
    active.delete(serial)
    app.off('will-quit', discardPartial)
    if (!retained) await unlink(local).catch(() => {})
  }
}

export async function recordScreen(
  win: BrowserWindow,
  adb: Adb,
  serial: string,
  dex: string,
  id: string,
  input: string,
  sessionId?: number
): Promise<Recording> {
  if (input.length > 512) throw Error('录屏参数无效')
  const options: RecordSettings = JSON.parse(input)
  if (
    !/^[a-f0-9-]{36}$/i.test(id) ||
    !options ||
    ![0, 480, 720, 1080].includes(options.size) ||
    ![2, 4, 8, 10].includes(options.bitrate) ||
    ![15, 30, 60, 120, 180].includes(options.seconds) ||
    typeof options.touches !== 'boolean'
  )
    throw Error('录屏参数无效')
  checkCapacity(serial)
  let stopped = false,
    cancelled = false
  let stream: ReturnType<Adb['streamFile']> | undefined
  const job = {
    id,
    stop: (cancel = false) => {
      if (cancel) cancelled = true
      if (stopped) return
      stopped = true
      stream?.proc.stdin.write('STOP\n')
    }
  }
  active.set(serial, job)
  const program = '/data/local/tmp/hitools-record-' + randomUUID() + '.dex'
  const local = join(app.getPath('temp'), 'hitools-' + randomUUID() + '.mp4')
  // An in-flight transfer is not a media lease yet. Normal shutdown must
  // also remove that partial file if the IPC request cannot finish.
  function discardPartial() {
    try {
      unlinkSync(local)
    } catch {
      /* Not created or already removed. */
    }
  }
  app.once('will-quit', discardPartial)
  let timer: NodeJS.Timeout | undefined
  let timedOut = false,
    uploaded = false,
    retained = false
  let touchesUnavailable = false
  function notify(state: Extract<RecordEvent, { id: string }>['state']) {
    if (!win.isDestroyed() && adb.isCurrent())
      win.webContents.send('adb:recording', { id, state, touchesUnavailable })
  }
  function deadline(seconds: number) {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      stream?.proc.kill()
    }, seconds * 1000)
  }
  try {
    await adb.verifyTarget()
    if (stopped) throw Error('已取消录屏')
    uploaded = true
    await adb.text(['push', dex, program])
    await adb.verifyTarget()
    if (stopped) throw Error('已取消录屏')
    stream = adb.streamFile(adb.deviceGuard() + command(program, options))
    const { proc, finished } = stream
    proc.stdin.on('error', () => {})
    deadline(20)
    let header = '',
      width = 0,
      height = 0,
      size = 0,
      received = 0
    // Only short control lines precede the binary stream. Never buffer
    // the recording in IPC or in the renderer.
    async function* decode(source: AsyncIterable<Buffer>) {
      for await (let chunk of source) {
        while (!size && chunk.length) {
          const newline = chunk.indexOf(10)
          const length = newline < 0 ? chunk.length : newline
          if (header.length + length > 128) throw Error('录屏响应异常')
          header += chunk.toString('utf8', 0, length)
          if (newline < 0) break
          chunk = chunk.subarray(newline + 1)
          if (!width && header === 'TOUCHES_OFF') {
            touchesUnavailable = true
            header = ''
            continue
          }
          if (header === 'TOUCHES_RESTORE_FAILED') {
            if (!win.isDestroyed()) win.webContents.send('adb:recording', { state: 'restoreFailed', serial })
            header = ''
            continue
          }
          const ready = header.match(/^READY ([1-9]\d{0,4}) ([1-9]\d{0,4})$/)
          const file = header.match(/^MP4 (\d+)$/)
          header = ''
          if (!width && ready) {
            width = Number(ready[1])
            height = Number(ready[2])
            deadline(options.seconds + 15)
            notify('recording')
          } else if (width && file) {
            size = Number(file[1])
            if (!size || size > 256 * 1024 * 1024) throw Error('录屏文件大小异常')
            deadline(180)
            notify('receiving')
          } else throw Error('录屏响应异常')
        }
        if (!size || !chunk.length) continue
        received += chunk.length
        if (received > size) throw Error('录屏文件大小异常')
        yield chunk
      }
    }
    const io = pipeline(proc.stdout, decode, createWriteStream(local, { flags: 'wx', mode: 0o600 }))
    let unverified = false
    try {
      await Promise.all([finished, io])
    } catch (e) {
      proc.kill()
      const [, write] = await Promise.allSettled([finished, io])
      // adb can lose its exit status after stdout has delivered every byte.
      if (write.status === 'fulfilled' && size && received === size) unverified = true
      else {
        if (timedOut) throw Error('录屏超时，请确认设备已解锁并保持亮屏')
        if (String(e).includes('No video frames'))
          throw Error(stopped ? '录屏已取消' : '未收到画面，请解锁设备并保持亮屏')
        if (String(e).includes('录屏')) throw e
        throw Error('录屏失败，请检查设备连接、可用空间或调低录制分辨率')
      }
    }
    if (cancelled) throw Error('已取消录屏')
    if (!size || received !== size) throw Error('录屏文件不完整，请重新录制')
    await validateRecording(local, size)
    // The guarded stream completed. A later probe failure must never erase
    // the only local copy, or attach it to a new device using this serial.
    const verified = async () => {
      try {
        await adb.verifyTarget()
        return true
      } catch {
        return false
      }
    }
    if (!unverified && !(await verified())) unverified = !adb.isCurrent() || !(await verified())
    if (cancelled) throw Error('已取消录屏')
    const clip = retainRecording(local, {
      serial,
      sessionId: unverified ? undefined : sessionId,
      unverified,
      size,
      width,
      height
    })
    retained = true
    return clip
  } finally {
    clearTimeout(timer)
    app.off('will-quit', discardPartial)
    active.delete(serial)
    if (!retained) await unlink(local).catch(() => {})
    if (uploaded && !retained && adb.isCurrent())
      await adb.shell(adb.deviceGuard() + 'rm -f ' + program, 3000).catch(() => {})
  }
}

export async function saveRecording(win: BrowserWindow, serial: string, url: string) {
  const item = recordingFile(serial, url)
  if (item.saving) throw Error('录屏正在保存')
  item.saving = true
  try {
    const pick = await dialog.showSaveDialog(win, {
      title: '保存录屏',
      defaultPath: 'HiTools-' + Date.now() + '.mp4',
      filters: [{ name: 'MP4', extensions: ['mp4'] }]
    })
    if (pick.canceled) return ''
    await atomicWrite(pick.filePath, (file) => file.writeFile(createReadStream(item.path)))
    item.clip.saved = true
    return '录屏已保存'
  } finally {
    item.saving = false
  }
}
