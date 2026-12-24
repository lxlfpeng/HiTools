import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Desktop } from '../shared/settings'

const blocked = () =>
  Array.from(document.querySelectorAll('dialog[open], [role=dialog], .flat-overlay')).some(
    (el) => el.getClientRects().length
  )
// MessagePort is transferred directly between isolated worlds, never proxied through contextBridge.
function channel(action: string, scope?: string) {
  return 'cast:' + action + (scope ? ':' + scope : '')
}
window.addEventListener('message', (e) => {
  if (e.source === window && e.data?.kind === 'cast:connect' && e.ports.length === 1)
    ipcRenderer.postMessage(channel('connect', e.data.scope), e.data.settings, [e.ports[0]])
})
let importVersion = 0
const desktop: Desktop = {
  storage: {
    inspect: () => ipcRenderer.invoke('storage:inspect'),
    clearRuntime: () => ipcRenderer.invoke('storage:runtime'),
    downloads: () => ipcRenderer.invoke('storage:downloads')
  },
  updates: {
    run: (action) => ipcRenderer.invoke('updates:run', action),
    listen(receive) {
      const listener = (_: Electron.IpcRendererEvent, state: Parameters<typeof receive>[0]) => receive(state)
      ipcRenderer.on('updates:state', listener)
      return () => {
        ipcRenderer.removeListener('updates:state', listener)
      }
    }
  },
  compression: {
    choose: () => ipcRenderer.invoke('compress:choose'),
    async add(file) {
      const version = importVersion
      const path = webUtils.getPathForFile(file)
      const data = path || file.size > 64 * 1024 * 1024 ? undefined : new Uint8Array(await file.arrayBuffer())
      if (version !== importVersion) return
      return ipcRenderer.invoke('compress:add', path, file.name, data)
    },
    change: (settings) => ipcRenderer.invoke('compress:settings', settings),
    action(kind, id) {
      if (kind === 'cancel' || kind === 'clear') importVersion++
      return ipcRenderer.invoke('compress:action', kind, id)
    },
    preview: (id, revision) => ipcRenderer.invoke('compress:preview', id, revision),
    save: (ids, single) => ipcRenderer.invoke('compress:save', ids, single),
    listen(fn) {
      const listener = (_event: Electron.IpcRendererEvent, rows: Parameters<typeof fn>[0]) => fn(rows)
      ipcRenderer.on('compress:rows', listener)
      return () => {
        ipcRenderer.removeListener('compress:rows', listener)
      }
    }
  },
  http: {
    send: (request) => ipcRenderer.invoke('http:send', request),
    cancel: () => ipcRenderer.send('http:cancel')
  },
  markdown: {
    chooseFolder: () => ipcRenderer.invoke('md:folder'),
    list: (id) => ipcRenderer.invoke('md:list', id),
    open: (id) => ipcRenderer.invoke('md:open', id),
    save: (id, name, text, images, as) => ipcRenderer.invoke('md:save', id, name, text, images, as),
    image: (id, path) => ipcRenderer.invoke('md:image', id, path),
    collapse: (id) => ipcRenderer.send('md:collapse', id),
    release: (id) => ipcRenderer.send('md:release', id),
    discard: (name) => ipcRenderer.sendSync('md:discard', name)
  },
  onApkChecks(fn) {
    const listener = (_event: Electron.IpcRendererEvent, status: Parameters<typeof fn>[0]) => fn(status)
    ipcRenderer.on('apk:checks', listener)
    return () => {
      ipcRenderer.removeListener('apk:checks', listener)
    }
  },
  manageApkRules: (cmd) => ipcRenderer.invoke('apk:manage', cmd),
  openApkProject: (url) => ipcRenderer.invoke('apk:project', url),
  apkRules: () => ipcRenderer.invoke('apk:rules'),
  adb: {
    castInspect: (kind, scope) => ipcRenderer.invoke(channel('inspect', scope), kind),
    castSettings: (scope) => ipcRenderer.invoke(channel('settings', scope)),
    castPin: (pinned) => ipcRenderer.invoke('cast:pin', pinned),
    castInstall: (files, scope) =>
      ipcRenderer.invoke(
        channel('install', scope),
        files.map((file) => webUtils.getPathForFile(file))
      ),
    onCastInstalled(receive) {
      const listener = (_: Electron.IpcRendererEvent, serial: string) => receive(serial)
      ipcRenderer.on('adb:cast-installed', listener)
      return () => ipcRenderer.removeListener('adb:cast-installed', listener)
    },
    castMedia: (action, data, scope) => ipcRenderer.invoke(channel('media', scope), action, data),
    castWindow: (action, scope) => ipcRenderer.send(channel('window', scope), action),
    onCastFullscreen(receive) {
      const listener = (_: Electron.IpcRendererEvent, full: boolean) => receive(full)
      ipcRenderer.on('cast:full', listener)
      return () => ipcRenderer.removeListener('cast:full', listener)
    },
    readApk: (id, source) => ipcRenderer.invoke('adb:apk-read', id, source),
    cancelApk: (id) => ipcRenderer.send('adb:apk-cancel', id),
    onApkProgress(receive) {
      const listener = (_: Electron.IpcRendererEvent, id: string, stage: string) => receive(id, stage)
      ipcRenderer.on('adb:apk-progress', listener)
      return () => {
        ipcRenderer.removeListener('adb:apk-progress', listener)
      }
    },
    onAppearance(receive) {
      const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof receive>[0]) => receive(data)
      ipcRenderer.on('adb:appearance', listener)
      return () => {
        ipcRenderer.removeListener('adb:appearance', listener)
      }
    },
    onManager(receive) {
      const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof receive>[0]) => receive(data)
      ipcRenderer.on('adb:manager', listener)
      return () => {
        ipcRenderer.removeListener('adb:manager', listener)
      }
    },
    onPerf(receive) {
      const listener = (_: Electron.IpcRendererEvent, ...args: Parameters<typeof receive>) => receive(...args)
      ipcRenderer.on('adb:perf', listener)
      return () => {
        ipcRenderer.removeListener('adb:perf', listener)
      }
    },
    onQrPair(receive) {
      const listener = (_: Electron.IpcRendererEvent, ...args: Parameters<typeof receive>) => receive(...args)
      ipcRenderer.on('adb:qr-pair', listener)
      return () => {
        ipcRenderer.removeListener('adb:qr-pair', listener)
      }
    },
    onDevices(receive) {
      const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof receive>[0]) => receive(data)
      ipcRenderer.on('adb:device-list', listener)
      return () => {
        ipcRenderer.removeListener('adb:device-list', listener)
      }
    },
    runFiles: (...args) => ipcRenderer.invoke('adb:files', ...args),
    runPackages: (...args) => ipcRenderer.invoke('adb:packages', ...args),
    installDrop: (serial, user, files, options) =>
      ipcRenderer.invoke(
        'adb:install-drop',
        serial,
        user,
        files.map((file) => webUtils.getPathForFile(file)),
        JSON.stringify(options)
      ),
    onPackageUpdate(receive) {
      const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof receive>[0]) => receive(data)
      ipcRenderer.on('adb:package-update', listener)
      return () => {
        ipcRenderer.removeListener('adb:package-update', listener)
      }
    },
    onPackageProgress(receive) {
      const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof receive>[0]) => receive(data)
      ipcRenderer.on('adb:package-progress', listener)
      return () => {
        ipcRenderer.removeListener('adb:package-progress', listener)
      }
    },
    onAppsBatch(receive) {
      const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof receive>[0]) => receive(data)
      ipcRenderer.on('adb:apps-batch', listener)
      return () => {
        ipcRenderer.removeListener('adb:apps-batch', listener)
      }
    },
    uploadDrop: (serial, folder, files) => {
      const paths = files.map((file) => webUtils.getPathForFile(file))
      if (!paths.length || paths.some((path) => !path)) throw Error('请从访达拖入本地文件或文件夹')
      return ipcRenderer.invoke('adb:drop', serial, folder, paths)
    },
    onRecording(receive) {
      const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof receive>[0]) => receive(data)
      ipcRenderer.on('adb:recording', listener)
      return () => ipcRenderer.removeListener('adb:recording', listener)
    },
    onTransfer(receive) {
      const listener = (_: Electron.IpcRendererEvent, data: Parameters<typeof receive>[0]) => receive(data)
      ipcRenderer.on('adb:transfer', listener)
      return () => {
        ipcRenderer.removeListener('adb:transfer', listener)
      }
    },
    run: (...args) => ipcRenderer.invoke('adb:run', ...args),
    start: (...args) => ipcRenderer.send('adb:start', ...args),
    resize: (...args) => ipcRenderer.send('adb:resize', ...args),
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
  hashHistory: (filter, page) => ipcRenderer.invoke('hash:history', filter, page),
  removeHashHistory: (command) => ipcRenderer.invoke('hash:remove-history', command),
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
  choosePhoto: () => ipcRenderer.invoke('document:photo'),
  exportQrPng: (action, data) => ipcRenderer.invoke('document:qr-png', action, data),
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
