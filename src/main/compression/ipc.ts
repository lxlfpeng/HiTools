import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { basename, extname, join, parse } from 'node:path'
import { mkdirSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { writeFile, rm, lstat } from 'node:fs/promises'
import { photoSizeLimit, photoTooLarge } from '../../shared/photo'
import { defaults, type CompressionSettings, type ExportReport } from '../../shared/compression'
import { CompressionQueue } from './queue'
import { publish } from './publish'

export function installCompression(getWindow: () => BrowserWindow | null, profile: string) {
  const folder = join(profile, 'compression-cache')
  let queue: CompressionQueue | undefined
  let saving = false
  let importVersion = 0
  const cleanup = () => {
    queue?.dispose()
    queue = undefined
    try {
      rmSync(folder, { recursive: true, force: true })
    } catch {
      /* Retry on next launch. */
    }
  }
  cleanup()
  function sender(event: Electron.IpcMainInvokeEvent, write = true) {
    const win = getWindow()
    if (!win || event.senderFrame !== win.webContents.mainFrame || (write && saving))
      throw Error('请求不可用')
    if (!queue) {
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      queue = new CompressionQueue(folder, (rows) => {
        if (!win.isDestroyed()) win.webContents.send('compress:rows', rows)
      })
      win.once('closed', cleanup)
      win.webContents.on('did-start-navigation', (event) => {
        if (event.isMainFrame && !event.isSameDocument) {
          importVersion++
          queue?.action('clear')
          queue?.change(defaults)
        }
      })
    }
    return { win, tasks: queue }
  }
  ipcMain.handle('compress:choose', async (event) => {
    const { win, tasks } = sender(event)
    const version = importVersion
    const choice = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    if (choice.canceled || tasks !== queue || version !== importVersion) return
    for (const path of choice.filePaths) tasks.add(path, basename(path))
    tasks.process()
  })
  ipcMain.handle('compress:add', async (event, path: string, name: string, data?: Uint8Array) => {
    const { tasks } = sender(event)
    const version = importVersion
    if (path) {
      if (typeof path !== 'string' || !(await lstat(path)).isFile()) throw Error('请选择普通图片')
      if (tasks !== queue || version !== importVersion) return
      tasks.add(path, basename(path))
    } else {
      if (typeof name !== 'string') throw Error('图片无效')
      const label = basename(name) || '粘贴的图片.png'
      if (!(data instanceof Uint8Array) || data.length > photoSizeLimit)
        tasks.add('', label, false, photoTooLarge)
      else {
        const temp = join(folder, randomUUID())
        await writeFile(temp, data, { flag: 'wx', mode: 0o600 })
        if (tasks !== queue || version !== importVersion) return rm(temp, { force: true })
        tasks.add(temp, label, true)
      }
    }
    tasks.process()
  })
  ipcMain.handle('compress:settings', (event, settings: CompressionSettings) => {
    const { tasks } = sender(event)
    if (
      typeof settings.palette !== 'boolean' ||
      typeof settings.webpLossless !== 'boolean' ||
      ![settings.pngQuality, settings.jpegQuality, settings.webpQuality].every(
        (v) => Number.isInteger(v) && v >= 1 && v <= 100
      )
    )
      throw Error('无效压缩设置')
    tasks.change(settings)
  })
  ipcMain.handle('compress:action', (event, kind, id) => {
    const { tasks } = sender(event)
    if (kind === 'clear' || kind === 'cancel') importVersion++
    tasks.action(kind, id)
  })
  ipcMain.handle('compress:preview', (event, id, revision) =>
    sender(event, false).tasks.preview(id, revision)
  )
  ipcMain.handle('compress:save', async (event, ids: number[], single: boolean) => {
    const { win, tasks } = sender(event)
    if (!Array.isArray(ids) || !ids.length || (single && ids.length !== 1)) throw Error('请选择图片')
    const files = ids.map((id) => {
      const entry = tasks.entries.get(id)
      if (!entry?.result || !entry.row.output || !entry.row.size) throw Error('请等待压缩完成')
      const { name, format } = entry.row
      const ext = format === 'jpeg' ? (/\.jpeg$/i.test(name) ? 'jpeg' : 'jpg') : format!
      const base = parse(basename(name)).name.replace(/[\\/:*?"<>|]/g, '_') || 'image'
      return {
        id,
        source: entry.result,
        ext,
        name: base + '-compressed.' + ext,
        bytes: entry.row.size - entry.row.output
      }
    })
    saving = true
    try {
      const first = files[0]
      const target = single
        ? (
            await dialog.showSaveDialog(win, {
              defaultPath: first.name,
              filters: [{ name: '图片', extensions: [first.ext] }]
            })
          ).filePath
        : (await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }))
            .filePaths[0]
      if (!target) return
      const report: ExportReport = { saved: 0, bytes: 0, errors: [] }
      for (const file of files) {
        const path = single
          ? target + (extname(target).toLowerCase() === '.' + file.ext ? '' : '.' + file.ext)
          : join(target, file.name)
        try {
          const saved = await publish(file.source, path)
          if (single) report.name = basename(saved)
          report.saved++
          report.bytes += file.bytes
        } catch {
          report.errors.push(file.id)
        }
      }
      return report
    } finally {
      saving = false
    }
  })
  return () => saving
}
