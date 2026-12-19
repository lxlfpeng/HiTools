import { BrowserWindow, clipboard, dialog, ipcMain } from 'electron'
import { atomicWrite } from './atomic'
import { readFile, lstat } from 'node:fs/promises'
import { basename } from 'node:path'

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
    clipboard.writeText(text)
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
    if (saving) throw Error('正在保存文件，请稍后重试')
    saving = true
    try {
      const choice = await dialog.showSaveDialog(win, {
        defaultPath: basename(name),
        filters: /\.json$/i.test(name) ? [{ name: 'JSON', extensions: ['json'] }] : undefined
      })
      if (choice.canceled || !choice.filePath) return false
      let target = choice.filePath
      if (/\.json$/i.test(name) && !/\.json$/i.test(target)) {
        target += '.json'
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
      await atomicWrite(target, (file) => file.writeFile(text, 'utf8'))
      return true
    } finally {
      saving = false
    }
  })
  return () => saving
}
