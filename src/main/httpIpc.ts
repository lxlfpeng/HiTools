import { ipcMain, type BrowserWindow } from 'electron'
import { sendHttp } from './http'

export function installHttp(getWindow: () => BrowserWindow | null) {
  let current: AbortController | undefined
  ipcMain.handle('http:send', async (event, input) => {
    const win = getWindow()
    if (!win || event.senderFrame !== win.webContents.mainFrame) throw Error('Invalid sender')
    if (current) return { error: '已有请求正在进行' }
    const controller = new AbortController()
    current = controller
    const cancel = () => controller.abort()
    const contents = win.webContents
    contents.once('destroyed', cancel)
    contents.once('did-start-loading', cancel)
    try {
      return await sendHttp(input, controller.signal)
    } catch (error) {
      return { error: error instanceof Error ? error.message : '发送失败' }
    } finally {
      contents.off('destroyed', cancel)
      contents.off('did-start-loading', cancel)
      current = undefined
    }
  })
  ipcMain.on('http:cancel', (event) => {
    if (event.senderFrame && event.senderFrame === getWindow()?.webContents.mainFrame) current?.abort()
  })
}
