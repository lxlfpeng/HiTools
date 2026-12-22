import { createHash } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { app, dialog, ipcMain, type BrowserWindow, type WebFrameMain } from 'electron'
import { algorithms, type Digests, type HashSource } from '../shared/hash'
import { HashHistory, textSource } from './hashHistory'

export function installHashes(getWindow: () => BrowserWindow | null, profile: string) {
  const history = new HashHistory(profile)
  app.once('will-quit', () => history.close())
  function sender(frame: WebFrameMain | null) {
    const win = getWindow()
    if (!win || frame !== win.webContents.mainFrame) throw Error('Invalid sender')
    return win
  }
  ipcMain.handle('hash:history', (event, filter, page) => {
    sender(event.senderFrame)
    return history.list(filter, page)
  })
  ipcMain.handle('hash:remove-history', (event, command) => {
    sender(event.senderFrame)
    history.remove(command)
  })
  let selected = ''
  let revision = 0
  ipcMain.handle('hash:choose', async (event) => {
    const win = sender(event.senderFrame)
    const result = await dialog.showOpenDialog(win, { properties: ['openFile'] })
    if (result.canceled) return
    selected = result.filePaths[0]
    return basename(selected)
  })
  ipcMain.handle('hash:calculate', async (event, operation, content, ticket) => {
    const win = sender(event.senderFrame)
    const hashes = algorithms.map((name) => createHash(name.replace('-', '')))
    let bytes = 0
    function add(data: Buffer) {
      bytes += data.byteLength
      hashes.forEach((hash) => hash.update(data))
    }
    let name = ''
    let source: HashSource
    if (operation === 'text' && typeof content === 'string') {
      add(Buffer.from(content))
      source = textSource(content)
    } else {
      if (operation !== 'cancel' && (operation !== 'repeat' || !selected)) return
      const id = ++revision
      if (operation === 'cancel') return
      const path = selected
      name = basename(path)
      const progress = (percent: number) => {
        if (!win.isDestroyed() && revision === id)
          win.webContents.send('hash:progress', { ticket, name, percent })
      }
      progress(0)
      const handle = await open(path, 'r')
      try {
        const before = await handle.stat()
        if (!before.isFile()) throw Error('Not a regular file')
        source = { kind: 'file', path, modified: before.mtimeMs }
        const buffer = Buffer.allocUnsafe(64 * 1024)
        let last = 0
        while (bytes < before.size) {
          if (id !== revision) return
          const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, before.size - bytes))
          if (!bytesRead) return 'changed'
          add(buffer.subarray(0, bytesRead))
          const percent = Math.min(99, Math.floor((bytes / before.size) * 100))
          if (percent !== last) {
            last = percent
            progress(percent)
          }
        }
        // The open file can be modified in place or the path can be replaced while reading.
        const after = await handle.stat()
        const current = await stat(path).catch(() => undefined)
        if (
          !current ||
          [after, current].some(
            (info) =>
              info.dev !== before.dev ||
              info.ino !== before.ino ||
              info.size !== bytes ||
              info.mtimeMs !== before.mtimeMs ||
              info.ctimeMs !== before.ctimeMs
          )
        )
          return 'changed'
      } finally {
        await handle.close()
      }
      if (id !== revision) return
    }
    const result: Digests = {
      name,
      bytes,
      values: Object.fromEntries(algorithms.map((alg, i) => [alg, hashes[i].digest('hex')]))
    }
    try {
      const batch = operation === 'text' && typeof ticket === 'string' ? ticket : undefined
      history.add(result, source, batch)
    } catch {
      result.historyFailed = true
    }
    return result
  })
}
