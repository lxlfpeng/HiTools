import { installAppUpdates } from './appUpdateIpc'
import { installCompression } from './compression/ipc'
import { installHttp } from './httpIpc'
import { installMarkdown } from './markdown'
import { installAdb } from './adb'
import { installStorage } from './storageIpc'
import { installSessions } from './sessions'
import { installApkCenter } from './apkCenter'
import { installHashes } from './hashes'
import { installDocuments } from './documents'
import { fitWindowBounds } from './windowBounds'
import { app, BrowserWindow, ipcMain, Menu, MenuItem, nativeTheme, protocol, screen, session } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { settings } from '../shared/settings'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'hitools-media',
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true }
  }
])
const mac = process.platform === 'darwin'
const devURL = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
// Keep development restarts and single-instance locking separate from installed builds.
const profile =
  app.commandLine.getSwitchValue('user-data-dir') ||
  join(app.getPath('appData'), devURL ? 'HiTools-Electron-Dev' : 'HiTools-Electron')
mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.setName('HiTools')
const file = join(profile, 'preferences.json')
const boundsFile = join(profile, 'window-size.json')
const defaultSize = { width: 1508, height: 916 }
const minSize = { minWidth: 900, minHeight: 610 }
let main: BrowserWindow | null = null

function loadSettings() {
  try {
    return settings(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return settings()
  }
}

function loadWindowState() {
  const primary = screen.getPrimaryDisplay().workArea
  const defaultWindowState = { bounds: fitWindowBounds(defaultSize, primary, []), maximized: false }
  try {
    const { x, y, width, height, maximized } = JSON.parse(readFileSync(boundsFile, 'utf8'))
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return defaultWindowState
    if (width < minSize.minWidth || height < minSize.minHeight) return defaultWindowState
    const bounds = fitWindowBounds(
      { x, y, width, height },
      primary,
      screen.getAllDisplays().map((display) => display.workArea)
    )
    return { bounds, maximized: maximized === true }
  } catch {
    return defaultWindowState
  }
}

function createWindow() {
  const saved = loadWindowState()
  const win = new BrowserWindow({
    ...saved.bounds,
    ...minSize,
    show: false,
    title: 'HiTools',
    autoHideMenuBar: true,
    ...(mac && {
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 18, y: 19 },
      // Deliver the activating click to the editor (including its fold gutter).
      acceptFirstMouse: true
    }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#3c3f41' : '#f2f2f2',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false
    }
  })
  main = win
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  const initial = win.getNormalBounds()
  // On macOS, minimizing a maximized window replaces its normal bounds with the zoomed frame.
  let beforeMaximize: Electron.Rectangle | undefined
  win.on('maximize', () => {
    beforeMaximize ??= win.getNormalBounds()
  })
  win.on('unmaximize', () => {
    if (!win.isMinimized()) beforeMaximize = undefined
  })
  win.once('ready-to-show', () => {
    if (saved.maximized) win.maximize()
    win.show()
  })
  win.on('close', (event) => {
    if (event.defaultPrevented) return
    const maximized = !win.isFullScreen() && (win.isMinimized() ? !!beforeMaximize : win.isMaximized())
    const bounds = beforeMaximize && !win.isNormal() ? beforeMaximize : win.getNormalBounds()
    const { x, y, width, height } = bounds
    const unchanged =
      x === initial.x && y === initial.y && width === initial.width && height === initial.height
    if (unchanged && maximized === saved.maximized) return
    try {
      writeFileSync(boundsFile + '.tmp', JSON.stringify({ ...bounds, maximized }), { mode: 0o600 })
      renameSync(boundsFile + '.tmp', boundsFile)
    } catch (error) {
      console.warn('无法保存主窗口状态', error)
    }
  })
  win.on('closed', () => {
    main = null
  })
  if (devURL) void win.loadURL(devURL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (!main) return createWindow()
    if (main.isMinimized()) main.restore()
    main.show()
    main.focus()
  })
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, respond) => respond(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    if (!devURL)
      session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        // Preserve Chromium's own policy for its built-in PDF viewer.
        if (details.resourceType !== 'mainFrame') return callback({})
        callback({
          responseHeaders: {
            ...details.responseHeaders,
            'Content-Security-Policy': [
              "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: hitools-media:; font-src 'self' data:; media-src hitools-media:; object-src 'none'; base-uri 'none'; frame-src hitools-media:; connect-src 'none'"
            ]
          }
        })
      })
    ipcMain.handle('preferences:load', (event) => {
      if (event.senderFrame !== main?.webContents.mainFrame) throw new Error('Invalid sender')
      return { version: app.getVersion(), preferences: loadSettings() }
    })
    ipcMain.handle('preferences:save', (event, input) => {
      if (event.senderFrame !== main?.webContents.mainFrame) throw new Error('Invalid sender')
      const data = settings(input)
      writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 })
      renameSync(file + '.tmp', file)
      nativeTheme.themeSource = data.theme
      setAppearance(data)
    })
    const saving = installDocuments(() => main)
    const savingMarkdown = installMarkdown(() => main)
    const savingImages = installCompression(() => main, profile)
    installSessions(
      profile,
      () => main,
      () => saving() || savingMarkdown() || savingImages()
    )
    installStorage(() => main, profile)
    installHashes(() => main, profile)
    installApkCenter(() => main, profile)
    installHttp(() => main)
    const initial = loadSettings()
    const { deviceBusy, setAppearance } = installAdb(() => main, initial)
    installAppUpdates(
      () => main,
      profile,
      () => loadSettings().autoCheckUpdates,
      deviceBusy
    )
    const command = (label: string, accelerator: string, id: string) => ({
      label,
      accelerator,
      click: () => main?.webContents.send('document:command', id)
    })
    nativeTheme.themeSource = initial.theme
    const menu = Menu.buildFromTemplate([
      {
        label: 'HiTools',
        submenu: [
          { label: '关于 HiTools', role: 'about' },
          {
            label: '设置…',
            accelerator: 'CmdOrCtrl+,',
            click: () => main?.webContents.send('settings:open')
          },
          { type: 'separator' },
          { role: 'hide', label: '隐藏 HiTools' },
          { role: 'quit', label: '退出 HiTools' }
        ]
      },
      {
        label: '文件',
        submenu: [command('打开文件…', 'Ctrl+O', 'open'), command('保存文件…', 'Ctrl+S', 'save')]
      },
      { role: 'editMenu', label: '编辑', id: 'edit' },
      {
        label: '工具',
        submenu: [
          {
            label: 'Markdown 管理器',
            click: () => main?.webContents.send('document:command', 'tool:markdown')
          },
          command('切换布局', 'Ctrl+L', 'layout'),
          command('新建标签', 'Ctrl+N', 'new'),
          { type: 'separator' },
          { label: 'HTTP 接口测试', click: () => main?.webContents.send('document:command', 'tool:http') },
          { label: '代码格式化', click: () => main?.webContents.send('document:command', 'tool:format') },
          { label: '颜色值转换', click: () => main?.webContents.send('document:command', 'tool:color') },
          { label: '内容对比', click: () => main?.webContents.send('document:command', 'tool:diff') },
          { label: '图片 EXIF 查看', click: () => main?.webContents.send('document:command', 'tool:exif') },
          { label: '图片压缩', click: () => main?.webContents.send('document:command', 'tool:compress') },
          { label: '二维码工具', click: () => main?.webContents.send('document:command', 'tool:qr') },
          { label: '密码生成器', click: () => main?.webContents.send('document:command', 'tool:password') }
        ]
      },
      { role: 'viewMenu', label: '视图' },
      { role: 'windowMenu', label: '窗口' }
    ])
    const edit = menu.getMenuItemById('edit')!.submenu!
    edit.insert(0, new MenuItem(command('清空', 'Ctrl+D', 'clear')))
    edit.insert(1, new MenuItem(command('格式化', mac ? 'Ctrl+F' : 'Ctrl+Shift+F', 'format')))
    edit.insert(2, new MenuItem(command('搜索内容', 'CmdOrCtrl+F', 'find')))
    edit.insert(3, new MenuItem({ type: 'separator' }))
    Menu.setApplicationMenu(menu)
    createWindow()
    app.on('activate', () => {
      if (!main) createWindow()
    })
  })
  app.on('window-all-closed', () => {
    if (!mac) app.quit()
  })
}
