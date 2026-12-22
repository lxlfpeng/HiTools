import { app } from 'electron'
import { open } from 'node:fs/promises'
import { apkStage } from './files'
import { captureApks } from './apkTransfer'
import type { client } from './client'
import type { InstalledApp, ApkChunk } from '../../shared/adb'

type Device = ReturnType<typeof client>
type Notify = (stage: string) => void
const limit = 512 * 1024 * 1024

// Serve only the chosen app, sequentially. Neither a host path nor an arbitrary
// remote path ever crosses this bridge. Yielding chunks bounds IPC copy sizes.
async function* chunks(adb: Device, { user, pkg }: InstalledApp, signal: AbortSignal, notify: Notify) {
  await adb.checkUser(user)
  const paths = await adb.apks(pkg, user)
  signal.throwIfAborted()
  const stage = await apkStage(app.getPath('sessionData'))
  try {
    const { path, size } = await captureApks(adb, pkg, user, paths, stage.dir, {
      signal,
      maxBytes: limit,
      progress: (i, n, name) =>
        notify(name ? '正在从设备读取 ' + i + ' / ' + n + '　' + name : '正在打包 ' + n + ' 个 APK…')
    })
    const name = pkg + (paths.length === 1 ? '.apk' : '.apks')
    const handle = await open(path, 'r')
    try {
      let done = 0
      while (done < size) {
        signal.throwIfAborted()
        const bytes = new Uint8Array(Math.min(4 * 1024 * 1024, size - done))
        const { bytesRead } = await handle.read(bytes)
        if (!bytesRead) throw Error('读取临时安装包失败')
        done += bytesRead
        yield { name, size, bytes: bytes.subarray(0, bytesRead), last: done === size }
      }
    } finally {
      await handle.close()
    }
  } finally {
    await stage.close()
  }
}

export function analysisReader() {
  let job:
    | {
        id: string
        serial: string
        controller: AbortController
        reader: ReturnType<typeof chunks>
        busy: boolean
        timer?: NodeJS.Timeout
      }
    | undefined
  function cancel(id?: string) {
    if (!job || (id !== undefined && job.id !== id)) return
    const previous = job
    job = undefined
    clearTimeout(previous.timer)
    previous.controller.abort()
    void previous.reader.return(undefined).catch(() => {})
  }
  async function next(id: string): Promise<ApkChunk> {
    const active = job
    if (!active || active.id !== id || active.busy) throw Error('分析请求已失效')
    active.busy = true
    clearTimeout(active.timer)
    try {
      const result = await active.reader.next()
      if (active !== job || result.done) throw Error('设备连接已变化，请重新选择应用')
      const { last, name, size, bytes } = result.value
      if (last) {
        await active.reader.return(undefined)
        if (active === job) job = undefined
      } else active.timer = setTimeout(() => cancel(id), 60000)
      return { name, size, bytes }
    } catch (e) {
      if (active === job) cancel(id)
      if (active.controller.signal.aborted && active !== job && e instanceof Error && e.name === 'AbortError')
        throw Error('已停止读取设备安装包')
      throw e
    } finally {
      active.busy = false
    }
  }
  function start(id: string, source: InstalledApp, adb: Device, notify: Notify) {
    cancel()
    const controller = new AbortController()
    job = {
      id,
      serial: source.serial,
      controller,
      busy: false,
      reader: chunks(adb, source, controller.signal, notify)
    }
    return next(id)
  }
  return {
    start,
    next,
    owns: (id: string) => job?.id === id,
    cancel,
    disconnect(serial: string) {
      if (job?.serial === serial) cancel()
    }
  }
}
