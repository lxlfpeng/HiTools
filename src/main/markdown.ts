import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { randomUUID, createHash } from 'node:crypto'
import { basename, dirname, extname, join, relative, isAbsolute, sep } from 'node:path'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import type { MarkdownImage } from '../shared/markdown'
import { referencedImages, saveWithImages } from './markdownAssets'
import { atomicWrite } from './atomic'

const filter = [{ name: 'Markdown', extensions: ['md', 'markdown', 'mdown'] }]
const markdown = /\.(md|markdown|mdown)$/i
const limit = 16 * 1024 * 1024
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const imageTypes: Record<string, string> = {
  '.png': 'png',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.webp': 'webp',
  '.gif': 'gif',
  '.avif': 'avif'
}
type Opened = { hash: string; bom: boolean; crlf: boolean }
async function checked(path: string, folder = false) {
  const info = await lstat(path)
  if ((folder ? !info.isDirectory() : !info.isFile()) || (await realpath(path)) !== path)
    throw Error('文件或目录已更改，请重新打开')
  if (!folder && info.size > limit) throw Error('单个文件不能超过 16 MiB')
  return path
}

export function installMarkdown(getWindow: () => BrowserWindow | null) {
  // Only the main process knows native paths. A tree entry must be opened before it can be written.
  const entries = new Map<string, string>()
  const ids = new Map<string, string>()
  const opened = new Map<string, Opened>()
  let saving = false
  let owner: BrowserWindow | undefined
  function sender(event: Pick<IpcMainInvokeEvent, 'senderFrame'>) {
    const win = getWindow()
    if (!win || event.senderFrame !== win.webContents.mainFrame) throw Error('Invalid sender')
    if (owner !== win) {
      owner = win
      const reset = () => {
        entries.clear()
        ids.clear()
        opened.clear()
      }
      win.webContents.on('did-navigate', reset)
      win.once('closed', () => {
        reset()
        owner = undefined
      })
    }
    return win
  }
  function entry(path: string, folder = false) {
    const id = ids.get(path) ?? randomUUID()
    entries.set(id, path)
    ids.set(path, id)
    return { name: basename(path), id, folder }
  }
  function resolve(id: string) {
    const path = entries.get(id)
    if (!path) throw Error('请重新打开文件或目录')
    return path
  }
  ipcMain.handle('md:folder', async (event) => {
    const choice = await dialog.showOpenDialog(sender(event), { properties: ['openDirectory'] })
    if (!choice.canceled) return entry(await realpath(choice.filePaths[0]), true)
  })
  ipcMain.handle('md:list', async (event, id: string) => {
    sender(event)
    const path = await checked(resolve(id), true)
    return (await readdir(path, { withFileTypes: true }))
      .filter(
        (item) =>
          !item.name.startsWith('.') && (item.isDirectory() || (item.isFile() && markdown.test(item.name)))
      )
      .map((item) => entry(join(path, item.name), item.isDirectory()))
      .sort(
        (a, b) =>
          Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
      )
  })
  ipcMain.handle('md:open', async (event, id?: string) => {
    const win = sender(event)
    if (!id) {
      const choice = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: filter })
      if (choice.canceled) return
      id = entry(await realpath(choice.filePaths[0])).id
    }
    const path = resolve(id)
    if (!markdown.test(path)) throw Error('请选择 Markdown 文件')
    const data = await readFile(await checked(path))
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
    if (!opened.has(id))
      opened.set(id, {
        hash: digest(data),
        bom: data.subarray(0, 3).equals(Buffer.from([239, 187, 191])),
        // Only normalize new breaks for files that use CRLF consistently.
        crlf: text.includes('\r\n') && !/(?<!\r)\n|\r(?!\n)/.test(text)
      })
    return { name: basename(path), id, text }
  })
  ipcMain.on('md:release', (event, id: string) => {
    sender(event)
    opened.delete(id)
  })
  ipcMain.handle('md:image', async (event, id: string, src: string) => {
    sender(event)
    if (!opened.has(id) || typeof src !== 'string' || isAbsolute(src) || src.includes(':')) return
    const root = dirname(resolve(id))
    const target = join(root, src)
    const rel = relative(root, target)
    const type = imageTypes[extname(target).toLowerCase()]
    if (!type || rel.startsWith('..' + sep) || isAbsolute(rel)) return
    try {
      const data = await readFile(await checked(target))
      return 'data:image/' + type + ';base64,' + data.toString('base64')
    } catch {
      return
    }
  })
  ipcMain.handle(
    'md:save',
    async (
      event,
      id: string | undefined,
      name: string,
      text: string,
      images: MarkdownImage[],
      as: boolean
    ) => {
      const win = sender(event)
      if (saving) throw Error('正在保存其他文档，请稍后重试')
      if (typeof text !== 'string' || Buffer.byteLength(text) > limit) throw Error('文档不能超过 16 MiB')
      const current = id ? opened.get(id) : undefined
      if (id && !current) throw Error('请重新打开文档')
      saving = true
      try {
        let path: string
        if (!id || as) {
          const choice = await dialog.showSaveDialog(win, {
            defaultPath: id ? resolve(id) : basename(name),
            filters: filter,
            properties: ['showOverwriteConfirmation', 'createDirectory']
          })
          if (choice.canceled || !choice.filePath) return
          const parent = await realpath(dirname(choice.filePath))
          path = join(parent, basename(choice.filePath))
          const append = !markdown.test(path)
          if (append) path += '.md'
          const existing = await lstat(path).catch((error) => {
            if (error.code !== 'ENOENT') throw error
          })
          if (existing) {
            await checked(path)
            const other = ids.get(path)
            if (other && other !== id && opened.has(other)) throw Error('目标文件已在另一个标签中打开')
            if (
              append &&
              (
                await dialog.showMessageBox(win, {
                  type: 'warning',
                  message: '目标已存在，是否覆盖？',
                  detail: path,
                  buttons: ['取消', '覆盖'],
                  cancelId: 0
                })
              ).response !== 1
            )
              return
          }
        } else path = resolve(id)
        const data = Buffer.from(
          (current?.bom ? '\ufeff' : '') + (current?.crlf ? text.replace(/\r?\n/g, '\r\n') : text)
        )
        if (data.length > limit) throw Error('文档不能超过 16 MiB')
        async function verifyOriginal() {
          if (!id || !current || resolve(id) !== path) return
          const hash = await checked(path)
            .then((p) => readFile(p))
            .then(digest)
            .catch(() => null)
          if (hash !== current.hash) throw Error('文件被外部修改或删除，已暂停自动保存。请另存为或重新打开。')
        }
        if (id && dirname(resolve(id)) !== dirname(path)) {
          const present = new Set(images.map((img) => img.path))
          for (const src of referencedImages(text)) {
            if (present.has(src)) continue
            const source = await checked(join(dirname(resolve(id)), src))
            images.push({ path: src, data: await readFile(source) })
          }
        }
        if (images.length) await verifyOriginal()
        await saveWithImages(dirname(path), images, checked, async () => {
          await verifyOriginal()
          await atomicWrite(path, (file) => file.writeFile(data))
        })
        const saved = entry(path)
        if (id && saved.id !== id) opened.delete(id)
        opened.set(saved.id, { hash: digest(data), bom: !!current?.bom, crlf: !!current?.crlf })
        return { name: saved.name, id: saved.id }
      } finally {
        saving = false
      }
    }
  )
  ipcMain.on('md:discard', (event, name: string) => {
    const win = sender(event)
    event.returnValue =
      dialog.showMessageBoxSync(win, {
        type: 'warning',
        message: name + ' 有未保存的更改',
        detail: '继续编辑并保存，或放弃未保存的更改。',
        buttons: ['继续编辑', '放弃更改'],
        cancelId: 0,
        defaultId: 0
      }) === 1
  })
  return () => saving
}
