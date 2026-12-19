import { contextBridge, ipcRenderer } from 'electron'
import type { Desktop } from '../shared/settings'

const blocked = () =>
  Array.from(document.querySelectorAll('dialog[open], [role=dialog], .flat-overlay')).some(
    (el) => el.getClientRects().length
  )
const desktop: Desktop = {
  adb: {
    run: (...args) => ipcRenderer.invoke('adb:run', ...args),
    start: (...args) => ipcRenderer.send('adb:start', ...args),
    input: (...args) => ipcRenderer.send('adb:input', ...args),
    stop: (id) => ipcRenderer.send('adb:stop', id),
    subscribe(receive) {
      const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof receive>[0]) => receive(data)
      ipcRenderer.on('adb:stream', listener)
      return () => {
        ipcRenderer.removeListener('adb:stream', listener)
      }
    }
  },
  readSession: () => ipcRenderer.invoke('session:read'),
  writeSession: (session, leaving) => ipcRenderer.sendSync('session:write', session, leaving),
  platform: process.platform,
  chooseHash: () => ipcRenderer.invoke('hash:choose'),
  hashes: (action, text, ticket) => ipcRenderer.invoke('hash:calculate', action, text, ticket),
  onHashProgress(run) {
    const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof run>[0]) => run(data)
    ipcRenderer.on('hash:progress', listener)
    return () => {
      ipcRenderer.removeListener('hash:progress', listener)
    }
  },
  copyText: (text) => ipcRenderer.invoke('document:copy', text),
  pasteText: () => ipcRenderer.invoke('document:paste'),
  chooseJson: () => ipcRenderer.invoke('json:choose'),
  readJson: (id) => ipcRenderer.invoke('json:read', id),
  cancelJson: (id) => ipcRenderer.send('json:cancel', id),
  openText: () => ipcRenderer.invoke('document:open'),
  saveText: (text, name) => ipcRenderer.invoke('document:save', text, name),
  onCommand(run) {
    const listener = (_: Electron.IpcRendererEvent, command: string) => {
      if (!blocked()) run(command)
    }
    ipcRenderer.on('document:command', listener)
    return () => {
      ipcRenderer.removeListener('document:command', listener)
    }
  },
  load: () => ipcRenderer.invoke('preferences:load'),
  save: (preferences) => ipcRenderer.invoke('preferences:save', preferences),
  onSettings(open) {
    const listener = () => {
      if (!blocked()) open()
    }
    ipcRenderer.on('settings:open', listener)
    return () => {
      ipcRenderer.removeListener('settings:open', listener)
    }
  }
}
contextBridge.exposeInMainWorld('desktop', desktop)
