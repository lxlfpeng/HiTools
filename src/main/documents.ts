import { BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain } from 'electron'
import { atomicWrite } from './atomic'
import { readFile, lstat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { photoSizeLimit, photoTooLarge, type PhotoSelection } from '../shared/photo'

export function installDocuments(getWindow: () => BrowserWindow | null) {
  let saving = false
  function sender(frame: Electron.WebFrameMain | null) {
    const win = getWindow()
    if (!win || frame !== win.webContents.mainFrame) throw new Error('Invalid sender')
    return win
  }
  ipcMain.handle('document:copy', (event, text: unknown) => {
    const win = sender(event.senderFrame)
    if (!win.isFocused() || typeof text !== 'string') throw new Error('Invalid clipboard request')
    return clipboard.writeText(text)
  })
  ipcMain.handle('document:paste', (event) => {
    const win = sender(event.senderFrame)
    if (!win.isFocused()) return ''
    return clipboard.readText()
  })
  async function readText(win: BrowserWindow, path: string, signal?: AbortSignal) {
    const bytes = await readFile(path, { signal })
    signal?.throwIfAborted()
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      const answer = await dialog.showMessageBox(win, {
        title: '选择编码',
        message: '文件不是有效的 UTF-8。尝试按 GBK 打开吗？保存时将使用 UTF-8。',
        buttons: ['是', '否'],
        cancelId: 1
      })
      signal?.throwIfAborted()
      if (!answer.response) return new TextDecoder('gbk', { fatal: true }).decode(bytes)
    }
  }
  ipcMain.handle('document:open', async (event) => {
    const win = sender(event.senderFrame)
    const choice = await dialog.showOpenDialog(win, { properties: ['openFile'] })
    if (choice.canceled) return
    const path = choice.filePaths[0]
    const text = await readText(win, path)
    if (text !== undefined) return { name: basename(path), text }
  })

  ipcMain.handle('document:photo', async (event): Promise<PhotoSelection | undefined> => {
    const win = sender(event.senderFrame)
    const choice = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [
        { name: '照片', extensions: ['jpg', 'jpeg', 'heic', 'heif', 'png', 'webp', 'avif', 'tif', 'tiff'] }
      ]
    })
    if (choice.canceled || win.isDestroyed()) return
    const path = choice.filePaths[0]
    try {
      const stat = await lstat(path)
      if (!stat.isFile()) return { error: '请选择普通图片文件。' }
      if (stat.size > photoSizeLimit) return { error: photoTooLarge }
      const data = await readFile(path)
      if (data.length > photoSizeLimit) return { error: photoTooLarge }
      return { name: basename(path), data }
    } catch {
      return { error: '无法读取图片，请确认文件存在且有读取权限。' }
    }
  })

  // Only the main process holds the native path. A selection can be read once.
  let nextId = 0
  const pending = new Map<number, string>()
  const reads = new Map<number, AbortController>()
  ipcMain.handle('json:choose', async (event) => {
    const win = sender(event.senderFrame)
    const choice = await dialog.showOpenDialog(win, { properties: ['openFile'] })
    if (choice.canceled || win.isDestroyed()) return
    const path = choice.filePaths[0]
    const id = ++nextId
    pending.set(id, path)
    return { id, name: basename(path) }
  })
  ipcMain.handle('json:read', async (event, id: number) => {
    const win = sender(event.senderFrame)
    const path = pending.get(id)
    if (!path) return
    pending.delete(id)
    const controller = new AbortController()
    reads.set(id, controller)
    try {
      return await readText(win, path, controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) throw error
    } finally {
      reads.delete(id)
    }
  })
  ipcMain.on('json:cancel', (event, id: number) => {
    if (!event.senderFrame || event.senderFrame !== getWindow()?.webContents.mainFrame) return
    pending.delete(id)
    reads.get(id)?.abort()
  })
  ipcMain.handle('document:save', async (event, text, name) => {
    const win = sender(event.senderFrame)
    if (typeof text !== 'string' || typeof name !== 'string') throw new Error('Invalid document')
    const extension = extname(name).slice(1).toLowerCase()
    return save(win, text, name, extension === 'json' || extension === 'svg' ? extension : undefined)
  })
  ipcMain.handle('document:qr-png', async (event, action: unknown, data: unknown) => {
    const win = sender(event.senderFrame)
    if (!(data instanceof Uint8Array) || data.length > 1024 * 1024) throw Error('Invalid QR image')
    const png = Buffer.from(data)
    if (!png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw Error('Invalid PNG')
    if (action === 'save') return save(win, png, 'qrcode.png', 'png')
    if (action !== 'copy' || !win.isFocused()) throw Error('Invalid clipboard request')
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })])
    return true
  })
  async function save(
    win: BrowserWindow,
    data: string | Buffer,
    name: string,
    extension?: 'json' | 'png' | 'svg'
  ) {
    if (saving) throw Error('正在保存文件，请稍后重试')
    saving = true
    try {
      const choice = await dialog.showSaveDialog(win, {
        defaultPath: basename(name),
        filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }] : undefined
      })
      if (choice.canceled || !choice.filePath) return false
      let target = choice.filePath
      if (extension && !target.toLowerCase().endsWith('.' + extension)) {
        target += '.' + extension
        // The OS checked the originally entered name only.
        if (
          await lstat(target).catch((error) => {
            if (error.code !== 'ENOENT') throw error
          })
        ) {
          const overwrite = await dialog.showMessageBox(win, {
            type: 'warning',
            title: '确认覆盖',
            message: '文件已存在，是否覆盖？\n' + target,
            buttons: ['覆盖', '取消'],
            defaultId: 1,
            cancelId: 1
          })
          if (overwrite.response !== 0) return false
        }
      }
      await atomicWrite(target, (file) => file.writeFile(data))
      return true
    } finally {
      saving = false
    }
  }
  return () => saving
}
