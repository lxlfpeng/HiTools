import { app, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { inspectStorage } from './storage'

export function installStorage(getWindow: () => BrowserWindow | null, profile: string) {
  function checked(event: IpcMainInvokeEvent) {
    const win = getWindow()
    if (!win || win.isDestroyed() || event.senderFrame !== win.webContents.mainFrame)
      throw Error('Invalid sender')
    return win.webContents.session
  }
  ipcMain.handle('storage:inspect', (event) => {
    checked(event)
    return inspectStorage(profile)
  })
  ipcMain.handle('storage:downloads', async (event) => {
    checked(event)
    if (await shell.openPath(app.getPath('downloads'))) throw Error('无法打开下载目录')
  })
  ipcMain.handle('storage:runtime', async (event) => {
    const session = checked(event)
    if ((await inspectStorage(profile, true)).unsafeRuntime) throw Error('缓存目录异常，已跳过清理')
    // Use Chromium's cache APIs only. Never erase a directory or clear origin storage.
    await session.clearCache()
    await session.clearCodeCaches({ urls: [] })
  })
}
