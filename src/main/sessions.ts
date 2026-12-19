import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { atomicWrite } from './atomic'
import { validateSession, type Session } from '../shared/session'

export function installSessions(
  profile: string,
  getWindow: () => BrowserWindow | null,
  saving: () => boolean
) {
  const path = join(profile, 'session.json')
  ipcMain.handle('session:read', async (event) => {
    if (!getWindow() || event.senderFrame !== getWindow()?.webContents.mainFrame)
      throw Error('Invalid sender')
    try {
      return validateSession(JSON.parse(await readFile(path, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  })
  // The renderer must know the outcome before Chromium completes beforeunload.
  ipcMain.on('session:write', async (event, data: Session | null | undefined, leaving: boolean) => {
    const win = getWindow()
    if (!win || win.webContents.mainFrame !== event.senderFrame) {
      event.returnValue = false
      return
    }
    try {
      if (leaving && saving()) {
        dialog.showMessageBoxSync(win, { message: '正在保存文件，请稍后再退出。' })
        event.returnValue = false
        return
      }
      if (data === null) await rm(path, { force: true })
      else if (data !== undefined) {
        const text = JSON.stringify(validateSession(data))
        await atomicWrite(path, (file) => file.writeFile(text, 'utf8'))
      }
      event.returnValue = true
    } catch (error) {
      const answer = dialog.showMessageBoxSync(win, {
        type: 'warning',
        title: '会话保存失败',
        message: leaving
          ? '无法保存本次会话。仍要退出吗？'
          : data === null
            ? '无法删除已保存的会话'
            : '无法保存本次会话',
        detail: String(error),
        buttons: leaving ? ['取消', '仍要退出'] : ['确定'],
        cancelId: 0,
        defaultId: 0
      })
      event.returnValue = leaving && answer === 1
    }
  })
}
