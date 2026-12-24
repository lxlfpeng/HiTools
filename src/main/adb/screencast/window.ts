import { app, BrowserWindow, screen, dialog } from 'electron'
import { open as openFile } from 'node:fs/promises'
import { atomicWrite } from '../../atomic'
import { maxFileBytes } from './actions'
import { basename, isAbsolute, join } from 'node:path'
import { cleanStagedApks, prepareApks } from './apk'
import { installApks } from '../install'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { stableCastIdentity, defaults, serverArgs, type CastSettings } from '../../../shared/screencast'
import { isPng } from '../client'
import { recordCast, stopRecording } from '../recording'
import { saveCapture } from '../captureLibrary'
import type { ResolveCast } from './session'
import { groupControls } from './group'
import { connect } from './session'
import type { CastFallback } from './diagnostics'

function focusWindow(win: BrowserWindow) {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

export function castWindows(
  dex: string,
  followAppearance: (win: BrowserWindow) => void,
  notifyLibrary: () => void
) {
  const staging = join(app.getPath('userData'), 'cast-apk-staging')
  cleanStagedApks(staging)
  app.on('will-quit', () => cleanStagedApks(staging))
  const group = groupControls()
  const windows = new Map<
    string,
    {
      win: BrowserWindow
      hardware: string
      disconnected: () => boolean
      detach: () => void
      close: () => void
      embedded: boolean
      sessionId?: number
    }
  >()
  function open(
    owner: BrowserWindow,
    serial: string,
    model: string,
    hardware: string,
    resolve: ResolveCast,
    embedded: boolean,
    sessionId?: number
  ) {
    const verified = stableCastIdentity(serial, hardware)
    // USB and wireless ADB can expose the same phone under different addresses.
    if (verified) {
      for (const [address, existing] of windows) {
        if (address === serial || existing.hardware !== hardware || !stableCastIdentity(address, hardware))
          continue
        if (existing.disconnected()) {
          existing.close()
          continue
        }
        if (existing.embedded) throw Error('该设备已在主窗口投屏，请先关闭内嵌投屏。')
        if (embedded) throw Error('该设备已在独立窗口投屏，请先关闭独立窗口。')
        return focusWindow(existing.win)
      }
    }
    const old = windows.get(serial)
    if (old && (old.hardware !== hardware || old.embedded || (!verified && old.sessionId !== sessionId)))
      old.close()
    else if (old) {
      if (embedded) throw Error('该设备已在独立窗口投屏，请先关闭独立窗口。')
      return focusWindow(old.win)
    }
    const scope = embedded ? randomUUID() : ''
    const channel = (action: string) => 'cast:' + action + (scope ? ':' + scope : '')
    const display = screen.getDisplayMatching(owner.getBounds())
    const win = embedded
      ? owner
      : new BrowserWindow({
          title: model + ' · ' + serial + ' · 实时投屏',
          width: 432,
          height: Math.min(display.workAreaSize.height, 820),
          minWidth: 360,
          minHeight: 340,
          backgroundColor: '#111317',
          show: false,
          autoHideMenuBar: true,
          webPreferences: {
            preload: join(__dirname, '../preload/index.js'),
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false
          }
        })

    const wc = win.webContents
    if (!embedded) {
      wc.setWindowOpenHandler(() => ({ action: 'deny' }))
      wc.on('will-navigate', (e) => e.preventDefault())
      wc.on('page-title-updated', (e) => e.preventDefault())
    }
    const key = createHash('sha256')
      .update(verified ? hardware : serial)
      .digest('hex')
    const file = join(app.getPath('userData'), 'cast-' + key + '.json')
    let saved: CastSettings = defaults
    let pinned = false
    function save(settings: CastSettings, top: boolean) {
      writeFileSync(file + '.tmp', JSON.stringify({ ...settings, pinned: top }), { mode: 0o600 })
      renameSync(file + '.tmp', file)
      saved = settings
      pinned = top
    }
    try {
      const prefs = { ...defaults, ...JSON.parse(readFileSync(file, 'utf8')) }
      serverArgs(prefs)
      if (!verified) prefs.clipboard = false
      pinned = prefs.pinned === true
      const { size, bitrate, fps, audio, recordAudio, recordAudioOffsetMs, clipboard, viewOnly, stayAwake } =
        prefs
      saved = { size, bitrate, fps, audio, recordAudio, recordAudioOffsetMs, clipboard, viewOnly, stayAwake }
    } catch {}
    if (!embedded && pinned) win.setAlwaysOnTop(true)
    let end: ReturnType<typeof connect> | undefined
    let fallback: CastFallback = {}
    let recording: string | undefined
    let landscape = false
    let requestedLandscape = false
    let closed = false
    const close = () => {
      cleanup()
      if (!embedded && !win.isDestroyed()) win.destroy()
    }
    windows.set(serial, {
      win,
      hardware,
      sessionId,
      embedded,
      close,
      disconnected: () => end?.stopped() ?? false,
      detach: () => end?.('设备已断开')
    })
    const pending = new Map<string, Promise<unknown>>()
    wc.ipc.handle(channel('inspect'), async (e, kind: string) => {
      if (e.senderFrame !== wc.mainFrame || !end) throw Error('当前无法读取设备数据')
      const session = end
      const existing = pending.get(kind)
      if (existing) return existing
      const read = async () => {
        const { adb } = await resolve()
        if (closed || session !== end || !adb.isCurrent()) throw Error('设备已断开')
        if (kind === 'display') return await adb.displaySize()
        if (kind === 'layout') return await adb.layout(dex)
        if (kind === 'sample') return await adb.sample()
        throw Error('无效投屏请求')
      }
      const result = read()
      pending.set(kind, result)
      try {
        return await result
      } finally {
        if (pending.get(kind) === result) pending.delete(kind)
      }
    })
    wc.ipc.handle(channel('settings'), (e) => {
      if (e.senderFrame !== wc.mainFrame) throw Error('无效窗口')
      return { ...saved, pinned: !embedded && pinned }
    })
    if (!embedded)
      wc.ipc.handle(channel('pin'), (e, value: boolean) => {
        if (e.senderFrame !== wc.mainFrame || typeof value !== 'boolean') throw Error('无效的置顶请求')
        save(saved, value)
        win.setAlwaysOnTop(value)
        return value
      })
    let installing = false
    wc.ipc.handle(channel('install'), async (e, files: string[]) => {
      if (e.senderFrame !== wc.mainFrame || !end || installing) throw Error('当前无法安装 APK')
      if (
        !Array.isArray(files) ||
        !files.length ||
        !files.every((f) => typeof f === 'string' && isAbsolute(f) && /\.apk$/i.test(f))
      )
        throw Error('请拖入本地 APK 文件')
      const session = end
      const adb = session.device()
      installing = true
      try {
        const withCopies = await prepareApks(files)
        const user = await adb.currentUser()
        session.device()
        const choice = await dialog.showMessageBox(win, {
          type: 'question',
          title: '安装 APK',
          message: '安装 ' + files.length + ' 个 APK？',
          detail:
            model +
            ' · ' +
            serial +
            '　Android 用户 ' +
            user +
            '\n\n' +
            files.map((f) => basename(f)).join('\n'),
          buttons: ['安装', '取消'],
          cancelId: 1,
          defaultId: 1
        })
        if (choice.response !== 0) return ''
        session.device()
        const result = await withCopies(staging, (copies) =>
          installApks(adb, user, copies, () => {
            session.device()
          })
        )
        if (!owner.isDestroyed() && (typeof result === 'string' || result.completed.length))
          owner.webContents.send('adb:cast-installed', serial)
        return result
      } finally {
        installing = false
      }
    })
    wc.ipc.handle(channel('media'), async (e, action, data) => {
      if (e.senderFrame !== wc.mainFrame) throw Error('无效窗口')
      if (action === 'saveActions' || action === 'loadActions') {
        const session = end
        if (!session) throw Error('请先连接设备')
        const peer = session.actions()
        const filters = [{ name: 'HiTools 操作记录', extensions: ['json'] }]
        if (action === 'saveActions') {
          const text = peer.exportActions()
          const pick = await dialog.showSaveDialog(win, {
            title: '导出操作',
            filters,
            defaultPath: 'HiTools-actions.json'
          })
          if (pick.canceled || !pick.filePath) return ''
          await atomicWrite(pick.filePath, (f) => f.writeFile(text, 'utf8'))
          return '操作已导出'
        }
        const pick = await dialog.showOpenDialog(win, {
          title: '导入操作',
          filters,
          properties: ['openFile']
        })
        if (pick.canceled || !pick.filePaths[0]) return ''
        const file = await openFile(pick.filePaths[0], 'r')
        try {
          const stat = await file.stat()
          if (!stat.isFile() || stat.size > maxFileBytes) throw Error('请使用 2 MiB 以内的操作文件')
          const bytes = Buffer.alloc(stat.size)
          const { bytesRead } = await file.read(bytes)
          if (bytesRead !== stat.size) throw Error('操作文件读取不完整')
          if (closed || end !== session) throw Error('投屏连接已变化，请重新导入')
          peer.importActions(bytes.toString('utf8'))
          return '已导入，请确认设备页面后再回放'
        } finally {
          await file.close()
        }
      }
      if (action === 'stop') {
        if (recording) stopRecording(serial, recording)
        return ''
      }
      if (action === 'png' && typeof data === 'string' && data.length < 64000000) {
        const bytes = Buffer.from(data.replace(/^data:image\/png;base64,/, ''), 'base64')
        if (isPng(bytes)) return saveCapture(win, serial, '', bytes).finally(notifyLibrary)
      }
      if (action !== 'record' || recording || !end) throw Error('无效的录制请求')
      const id = scope || randomUUID()
      recording = id
      const session = end
      try {
        const { adb, sessionId } = await resolve()
        if (closed || win.isDestroyed() || session !== end || !adb.isCurrent()) throw Error('设备已断开')
        const withAudio = saved.recordAudio && data !== 'silent'
        const { clip, reason } = await recordCast(win, adb, serial, id, session.capture, withAudio, sessionId)
        notifyLibrary()
        if (closed || win.isDestroyed()) return ''
        const savedFile = await saveCapture(win, serial, clip.url)
        if (reason)
          return reason + (savedFile ? ' · 已保存部分录屏' : ' · 部分录屏已保留在「概览 → 媒体记录」')
        return (
          (withAudio ? '带声音录屏' : '无声录屏') + (savedFile ? '已保存' : '已保留在「概览 → 媒体记录」')
        )
      } finally {
        recording = undefined
        notifyLibrary()
      }
    })
    wc.ipc.on(channel('connect'), (e, input: CastSettings & { automatic?: boolean }) => {
      if (e.senderFrame !== wc.mainFrame || e.ports.length !== 1) return
      pending.clear()
      const port = e.ports[0]
      end?.()
      try {
        serverArgs(input)
        const {
          size,
          bitrate,
          fps,
          audio,
          recordAudio,
          recordAudioOffsetMs,
          clipboard,
          viewOnly,
          stayAwake
        } = input
        const settings = {
          size,
          bitrate,
          fps,
          audio,
          recordAudio,
          recordAudioOffsetMs,
          clipboard,
          viewOnly,
          stayAwake
        }
        // Automatic retries continue the fallback ladder. Explicit actions try the saved preference again.
        if (input.automatic !== true) fallback = {}
        if (JSON.stringify(settings) !== JSON.stringify(saved)) {
          fallback = {}
          save(settings, pinned)
        }
        end = connect(resolve, port, settings, win, group, model + ' · ' + serial, fallback)
      } catch {
        port.postMessage({ error: '无法读取或保存投屏参数' })
        port.close()
      }
    })
    wc.ipc.on(channel('window'), (e, action) => {
      if (e.senderFrame !== wc.mainFrame) return
      if (embedded) {
        if (action === 'close') cleanup()
        return
      }
      if (action === 'full' || action === 'exit') win.setFullScreen(action === 'full')
      if (action !== 'portrait' && action !== 'landscape') return
      requestedLandscape = action === 'landscape'
      applyOrientation()
    })
    function applyOrientation() {
      if (
        closed ||
        win.isDestroyed() ||
        landscape === requestedLandscape ||
        win.isFullScreen() ||
        win.isMaximized()
      )
        return
      landscape = requestedLandscape
      const [width, height] = win.getSize()
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      const w = Math.min(area.width, height),
        h = Math.min(area.height, width)
      const [x, y] = win.getPosition()
      win.setBounds({
        x: Math.min(x, area.x + area.width - w),
        y: Math.min(y, area.y + area.height - h),
        width: w,
        height: h
      })
    }
    function onNavigate(e: Electron.Event & { isMainFrame: boolean; isSameDocument: boolean }) {
      if (e.isMainFrame && !e.isSameDocument) {
        if (embedded) cleanup()
        else end?.()
      }
    }
    function cleanup() {
      if (closed) return
      closed = true
      end?.()
      end = undefined
      if (recording) stopRecording(serial, recording)
      windows.delete(serial)
      win.off('closed', cleanup)
      if (!wc.isDestroyed()) {
        wc.off('did-start-navigation', onNavigate)
        wc.off('render-process-gone', close)
        for (const name of ['settings', 'inspect', 'media', 'pin', 'install'])
          wc.ipc.removeHandler(channel(name))
        for (const name of ['connect', 'window']) wc.ipc.removeAllListeners(channel(name))
      }
    }
    win.once('closed', cleanup)
    wc.on('render-process-gone', close)
    wc.on('did-start-navigation', onNavigate)
    if (embedded) return scope
    followAppearance(win)
    win.on('enter-full-screen', () => wc.send('cast:full', true))
    // Let the native window finish restoring its bounds before applying a pending rotation.
    win.on('unmaximize', () => setImmediate(applyOrientation))
    win.on('leave-full-screen', () => {
      wc.send('cast:full', false)
      setImmediate(applyOrientation)
    })
    win.once('ready-to-show', () => win.show())
    const url = new URL(owner.webContents.getURL())
    url.hash = 'cast'
    void win.loadURL(url.href).catch(() => win.destroy())
  }
  return {
    open,
    active: () => windows.size > 0,
    detach: (serial: string) => windows.get(serial)?.detach(),
    close: (serial: string) => windows.get(serial)?.close(),
    reset: () => windows.forEach(({ close }) => close())
  }
}
