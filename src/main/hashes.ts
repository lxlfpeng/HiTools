import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { dialog, ipcMain, type BrowserWindow } from 'electron'
import type { Digests } from '../shared/settings'

const algorithms = ['MD5', 'SHA-1', 'SHA-256', 'SHA-512'] as const
export function installHashes(getWindow: () => BrowserWindow | null) {
  let selected = ''
  let stream: ReturnType<typeof createReadStream> | undefined
  let revision = 0
  ipcMain.handle('hash:choose', async (event) => {
    const win = getWindow()
    if (!win || event.senderFrame !== win.webContents.mainFrame) throw Error('Invalid sender')
    const result = await dialog.showOpenDialog(win, { properties: ['openFile'] })
    if (result.canceled) return
    selected = result.filePaths[0]
    return basename(selected)
  })
  ipcMain.handle('hash:calculate', async (event, operation, content, ticket) => {
    const win = getWindow()
    if (!win || event.senderFrame !== win.webContents.mainFrame) throw Error('Invalid sender')
    const hashes = algorithms.map((name) => createHash(name.replace('-', '')))
    let bytes = 0
    function add(data: Buffer) {
      bytes += data.byteLength
      hashes.forEach((hash) => hash.update(data))
    }
    let name = ''
    if (operation === 'text' && typeof content === 'string') add(Buffer.from(content))
    else {
      if (operation !== 'cancel' && (operation !== 'repeat' || !selected)) return
      const id = ++revision
      stream?.destroy()
      if (operation === 'cancel') return
      const path = selected
      name = basename(path)
      const progress = (percent: number) => {
        if (!win.isDestroyed() && revision === id)
          win.webContents.send('hash:progress', { ticket, name, percent })
      }
      progress(0)
      const { size } = await stat(path)
      if (id !== revision) return
      const reader = (stream = createReadStream(path))
      let last = 0
      try {
        for await (const chunk of reader) {
          if (id !== revision) return
          add(chunk)
          const percent = Math.min(99, Math.floor((bytes / Math.max(1, size)) * 100))
          if (percent !== last) {
            last = percent
            progress(percent)
          }
        }
        if (id !== revision) return
      } finally {
        if (reader === stream) stream = undefined
      }
    }
    return {
      name,
      bytes,
      values: Object.fromEntries(algorithms.map((alg, i) => [alg, hashes[i].digest('hex')]))
    } satisfies Digests
  })
}
