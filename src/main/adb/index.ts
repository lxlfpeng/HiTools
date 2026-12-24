import type { Appearance } from '../../shared/settings'
import { perfSessions } from './perfSessions'
import { app, clipboard, ClipboardItem, dialog, ipcMain, type BrowserWindow } from 'electron'
import { join, posix } from 'node:path'
import { checkServer } from './server'
import {
  adbName,
  detectAdb,
  executableStamp,
  readSource,
  saveSource,
  sourceOptions,
  validAdbPath
} from './source'
import {
  cleanFiles,
  clearTransfers,
  fileTransfers,
  fileVersionGuard,
  listFiles,
  revealDownload,
  sourceVersion,
  transferring,
  transferHistory
} from './files'
import { createHash } from 'node:crypto'
import { apkVersions } from './apkTransfer'
import { analysisReader } from './apkReader'
import { processInfo, signalAccess } from './processActions'
import { applyPackageAction, clearCachedUsage, launcher, runPackageBatch } from './packageActions'
import { appTool } from './appTools'
import { packageService } from './apps'
import { recordScreen, stopRecording, recordingInProgress } from './recording'
import { closeMedia, installMedia, mediaUrl } from './media'
import {
  captureHistory,
  recordings,
  retainScreenshot,
  revealCapture,
  saveCapture,
  savingCapture
} from './captureLibrary'
import { cliStream, deviceShell, verifiedStream, type Stream } from './streams'
import { stableCastIdentity } from '../../shared/screencast'
import { installApks, installOptions } from './install'
import { castWindows } from './screencast/window'
import { pairViaQr } from './qrPairing'
import { createDeviceManager, deviceInfo, wirelessMode } from './deviceManager'
import { changeQuickSetting, overview, overviewCommand } from './deviceOverview'
import { openAdbCli, rootMode } from './overview'
import {
  child,
  devices,
  metrics,
  metricsFor,
  packageId,
  processes,
  quote,
  remotePath,
  topCommand
} from './protocol'
import { client, deviceAt, isPng, run } from './client'
import type {
  AdbAction,
  FileTarget,
  AdbProgram,
  InstalledApp,
  AdbResults,
  Device,
  LogcatEntry,
  Package,
  PackageAction,
  StreamKind
} from '../../shared/adb'

function tcp(port: string) {
  if (!/^\d{1,5}$/.test(port) || +port > 65535 || +port === 0) throw Error('端口范围为 1–65535')
  return 'tcp:' + port
}
function assertPackage(name: string) {
  if (!packageId.test(name)) throw Error('无效的包名')
}

export function installAdb(getWindow: () => BrowserWindow | null, initial: Appearance) {
  const profile = app.getPath('userData')
  const perf = perfSessions(join(profile, 'performance'))
  const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build')
  const bundled = join(resources, 'adb', process.platform, adbName)
  let options = readSource(profile)
  let picked = ''
  let path = ''
  let protocol = 0
  let stamp = ''
  let detecting: Promise<void> | undefined

  function activate(next: AdbProgram) {
    const nextStamp = executableStamp(next.path)
    if (path && (path !== next.path || stamp !== nextStamp)) reset()
    path = next.path
    protocol = next.protocol
    stamp = nextStamp
  }

  // Re-check a replaced or missing executable before the next scan. Do not
  // replay a device operation, or switch sources on a transport error.
  async function ensureProgram() {
    if (stamp && stamp === executableStamp(path)) return
    if (!detecting) {
      const original = options
      detecting = detectAdb(original, bundled)
        .then((found) => {
          if (options !== original) throw Error('ADB 已切换，请重试')
          activate(found)
        })
        .finally(() => {
          detecting = undefined
        })
    }
    await detecting
  }
  let manager: BrowserWindow | null = null
  let { theme, palette } = initial
  const appearanceListeners = new Set<() => void>()
  function followAppearance(win: BrowserWindow) {
    const sync = () => win.webContents.send('adb:appearance', { theme, palette })
    appearanceListeners.add(sync)
    win.webContents.on('did-finish-load', sync)
    win.once('closed', () => appearanceListeners.delete(sync))
  }
  function setAppearance(next: Appearance) {
    if (theme === next.theme && palette === next.palette) return
    theme = next.theme
    palette = next.palette
    appearanceListeners.forEach((sync) => sync())
  }

  let pairing: { owner: BrowserWindow; id: string; controller: AbortController } | undefined
  function cancelPairing(owner?: BrowserWindow) {
    if (pairing && (!owner || owner === pairing.owner)) {
      pairing.controller.abort()
      pairing = undefined
    }
  }
  let scanGeneration = 0
  let serverGeneration = 0
  let sessionId = 0
  let embeddedRequest = 0
  const states = new Map<
    string,
    Device & { hardware?: string; packageRevision?: number; clearedUsage?: Set<string> }
  >()
  const services = new Map<string, ReturnType<typeof packageService>>()
  const dex = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'build/apps.dex')
  // UiAutomation only allows one active reader per device.
  const layoutReads = new Map<string, Promise<void>>()
  async function readLayout<T>(serial: string, read: () => Promise<T>) {
    const request = (layoutReads.get(serial) ?? Promise.resolve()).then(read)
    const done = request.then(
      () => {},
      () => {}
    )
    layoutReads.set(serial, done)
    try {
      return await request
    } finally {
      if (layoutReads.get(serial) === done) layoutReads.delete(serial)
    }
  }
  const inventories = new Map<string, { user: string; packages: Map<string, Package> }>()
  function closePackages(serial: string) {
    services.get(serial)?.close()
    services.delete(serial)
    inventories.delete(serial)
  }
  function cachedPackages(serial: string, user: string) {
    const inventory = inventories.get(serial)
    return inventory?.user === user ? inventory.packages : undefined
  }
  const casts = castWindows(dex, followAppearance, () =>
    getWindow()?.webContents.send('adb:recording', { state: 'library', clips: captureHistory() })
  )
  const streams = new Map<string, Stream & { serial: string }>()
  const apkReader = analysisReader()
  // Statistics must not invalidate an application-management selection or a
  // confirmed batch while it refreshes the full package inventory.
  const scanLists = new Map<string, { user: string; ids: Map<string, string | undefined> }>()
  const scanReader = analysisReader()
  function forget(serial: string) {
    perf.close(serial)
    casts.detach(serial)
    scanLists.delete(serial)
    scanReader.disconnect(serial)
    apkReader.disconnect(serial)
    states.delete(serial)
    clearTransfers(serial)
    closePackages(serial)
    stopRecording(serial)
    closeMedia(undefined, serial)
    for (const [id, stream] of streams) if (stream.serial === serial) stop(id)
  }
  function updateDevices(list: Device[]) {
    const next = new Map(list.map((d) => [d.serial, d]))
    for (const [id, prev] of states) {
      const device = next.get(id)
      // Preserve the session object only while this exact connection stays online.
      if (
        prev.state !== 'device' ||
        device?.state !== 'device' ||
        prev.transportId !== device.transportId ||
        prev.model !== device.model
      )
        forget(id)
    }
    for (const device of list) {
      if (device.state === 'device') device.sessionId = states.get(device.serial)?.sessionId ?? ++sessionId
      if (!states.has(device.serial)) states.set(device.serial, { ...device })
    }
  }
  function stop(id: string) {
    const proc = streams.get(id)
    streams.delete(id)
    proc?.kill()
  }
  function reset() {
    cancelPairing()
    apkReader.cancel()
    scanReader.cancel()
    scanLists.clear()
    serverGeneration++
    scanGeneration++
    for (const serial of services.keys()) closePackages(serial)
    perf.reset()
    casts.reset()
    states.clear()
    clearTransfers()
    stopRecording()
    closeMedia()
    for (const id of streams.keys()) stop(id)
  }
  installMedia((serial) => states.get(serial)?.state === 'device')
  app.on('will-quit', cleanFiles)
  app.on('will-quit', () => {
    reset()
    closeMedia(undefined, undefined, true)
  })
  function canCloseOwner(win: BrowserWindow) {
    if (savingCapture()) {
      dialog.showMessageBoxSync(win, { message: '正在保存文件，请稍后再关闭窗口。' })
      return false
    }
    if (!recordingInProgress() && !recordings().some((clip) => !clip.saved)) return true
    const result = dialog.showMessageBoxSync(win, {
      type: 'warning',
      message: '放弃录屏并关闭窗口？',
      detail: '正在录制和尚未保存的视频将丢失。可以取消关闭，先到「概览 → 媒体记录」中保存。',
      buttons: ['取消', '放弃并关闭'],
      defaultId: 0,
      cancelId: 0
    })
    return result === 1
  }
  // Electron can start closing cast windows before the owner receives 'close'.
  // A cancelled quit must leave their recording sessions running.
  let approvedOwner: BrowserWindow | undefined
  app.on('before-quit', (event) => {
    const owner = getWindow()
    if (!owner || owner.isDestroyed()) return
    if (!canCloseOwner(owner)) return event.preventDefault()
    approvedOwner = owner
    // Do not reuse consent if another handler cancels this quit.
    setImmediate(() => {
      approvedOwner = undefined
    })
  })
  app.on('browser-window-created', (_, win) => {
    // Closing the auxiliary manager must not reset the main window's ADB sessions.
    const resetOwner = () => {
      if (win !== getWindow()) return
      manager?.destroy()
      reset()
    }
    win.on('close', (event) => {
      if (win !== getWindow()) return
      if (approvedOwner === win) {
        approvedOwner = undefined
        return
      }
      if (!canCloseOwner(win)) event.preventDefault()
    })
    win.on('closed', () => {
      cancelPairing(win)
      if (win !== getWindow()) return
      // Prevent pending MP4 finalizers from publishing discarded clips after macOS reopens.
      stopRecording(undefined, undefined, true)
      resetOwner()
      closeMedia(undefined, undefined, true)
    })
    win.webContents.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) {
        cancelPairing(win)
        resetOwner()
      }
    })
    win.webContents.on('render-process-gone', () => {
      cancelPairing(win)
      resetOwner()
    })
  })
  function target(serial: string, batch = false) {
    const session = states.get(serial)
    if (session?.state !== 'device') throw Error('设备未连接，请刷新设备列表')
    if (batch && !session.transportId && /:\d+$|_adb-tls-connect\._tcp/.test(serial))
      throw Error('无线设备缺少连接标识，请升级 ADB 或改用 USB 后重试')
    const current = () => states.get(serial) === session
    return client(path, serial, session.transportId, current, session, () => {
      if (current()) forget(serial)
    })
  }

  function serviceFor(serial: string, adb: ReturnType<typeof client>) {
    // An old user/path lookup may finish after reload or reconnect. Never let
    // that request install a service bound to the previous transport.
    if (!adb.isCurrent()) throw Error('设备连接已变化，请重新选择设备')
    let service = services.get(serial)
    if (!service) {
      service = packageService(adb, dex)
      services.set(serial, service)
    }
    return service
  }

  async function readPackage(adb: ReturnType<typeof client>, serial: string, user: string, pkg: string) {
    const service = serviceFor(serial, adb)
    const cached = cachedPackages(serial, user)
    const rows = await service.read(pkg, user, cached ?? new Map())
    await adb.checkUser(user)
    if (services.get(serial) !== service) throw Error('设备连接已变化')
    const row = rows.find((a) => a.id === pkg)
    if (row) cached?.set(pkg, row)
    else cached?.delete(pkg)
    return row ?? null
  }

  async function changePackageState(
    win: BrowserWindow,
    adb: ReturnType<typeof client>,
    serial: string,
    user: string,
    pkg: string,
    action: 'enable' | 'disable' | 'thaw',
    current: () => boolean
  ) {
    const refresh = async () => {
      const app = await readPackage(adb, serial, user, pkg)
      if (win.isDestroyed() || !current()) throw Error('设备或应用列表已变化')
      win.webContents.send('adb:package-update', { serial, user, id: pkg, app })
      if (!app) throw Error('应用不存在，请刷新列表')
      return app
    }
    // Revalidate after confirmation, including each target of a mixed batch.
    const before = await refresh()
    if (!before.enabled && before.frozen == null) throw Error('速冻状态未知，请刷新后重试')
    if (action === 'enable' && before.frozen) throw Error('应用已速冻，请单独选择“解冻并启动”')
    if (action === 'thaw' ? !before.frozen : before.enabled !== (action === 'disable'))
      throw Error('应用状态已变化，请重新选择操作')
    await applyPackageAction(adb, action, user, pkg)
    const after = await refresh()
    if (action === 'disable' ? after.enabled || after.frozen !== false : !after.enabled)
      throw Error(
        action === 'thaw' ? '解冻未生效，请从手机桌面打开应用后刷新' : '操作未生效，请检查手机上的应用状态'
      )
    return action === 'thaw' ? '已解冻并启动 ' + pkg : '操作成功'
  }

  async function exportApk(
    win: BrowserWindow,
    adb: ReturnType<typeof client>,
    transfers: ReturnType<typeof fileTransfers>,
    serial: string,
    user: string,
    pkg: string,
    folder?: string
  ) {
    // Resolve the path before reading metadata. The transfer rechecks it before and after pull.
    assertPackage(pkg)
    await adb.checkUser(user)
    const paths = await adb.apks(pkg, user)
    const info = await readPackage(adb, serial, user, pkg)
    // The inventory has already changed, even if the picker is subsequently cancelled.
    if (!win.isDestroyed()) win.webContents.send('adb:package-update', { serial, user, id: pkg, app: info })
    if (!info) throw Error('未找到应用，请刷新列表后重试')
    return transfers.exportApk(paths, info, user, folder)
  }

  function deviceConfirmation(win: BrowserWindow, serial: string) {
    const session = states.get(serial)
    return async (message: string, user?: string) => {
      const answer = await dialog.showMessageBox(win, {
        type: 'warning',
        message,
        detail: '设备  ' + serial + (user ? '　Android 用户 ' + user : ''),
        buttons: ['继续', '取消'],
        cancelId: 1,
        defaultId: 1
      })
      return answer.response === 0 && states.get(serial) === session
    }
  }

  async function request(
    win: BrowserWindow,
    serial: string,
    action: AdbAction,
    arg = '',
    value = '',
    { dropped, listedVersion }: { dropped?: string[]; listedVersion?: string } = {}
  ): Promise<AdbResults[AdbAction]> {
    if (typeof arg !== 'string' || typeof value !== 'string' || typeof serial !== 'string')
      throw Error('参数无效')
    if (action === 'adbSource') return options
    if (action === 'browseAdb') {
      const choice = await dialog.showOpenDialog(win, {
        title: '选择 Android SDK 的 adb 程序',
        properties: ['openFile']
      })
      if (choice.canceled) return ''
      const next = choice.filePaths[0]
      if (!validAdbPath(next)) throw Error('请选择 adb 或 adb.exe')
      picked = next
      return picked
    }
    if (action === 'detectAdb' || action === 'testAdb' || action === 'saveAdb') {
      // Never run a renderer-supplied executable without a native file selection.
      if (value !== options.custom && value !== picked) throw Error('请通过浏览选择 ADB 程序')
      const draft = sourceOptions(arg, value)
      const next = await detectAdb(draft, bundled)
      if (action === 'detectAdb') return next
      await checkServer(next.protocol)
      if (action === 'testAdb') {
        const list = devices((await run(next.path, ['devices', '-l'])).toString())
        return { ...next, count: list.length, online: list.filter((d) => d.state === 'device').length }
      }
      const changed = path !== next.path || stamp !== executableStamp(next.path)
      if (changed && recordingInProgress()) throw Error('请先停止录屏，再切换 ADB')
      saveSource(profile, draft)
      activate(next)
      options = draft
      picked = ''
      return { changed }
    }
    if (['openAdbCli', 'restartAdb', 'connect'].includes(action)) await ensureProgram()
    if (action === 'openAdbCli') return openAdbCli(path)
    if (action === 'restartAdb') {
      const current = path
      const answer = await dialog.showMessageBox(win, {
        type: 'warning',
        message: '重启本机 ADB 服务？',
        detail: '所有设备的调试连接、终端和端口映射都会中断。无线设备可能需要重新连接。',
        buttons: ['重启 ADB', '取消'],
        cancelId: 1,
        defaultId: 1
      })
      if (answer.response !== 0) return ''
      if (current !== path) throw Error('ADB 已切换，请重试')
      await run(current, ['kill-server'])
      reset()
      await run(current, ['start-server'])
      return '本机 ADB 服务已重启'
    }
    if (action === 'openManager') {
      if (!manager) {
        manager = createDeviceManager(win)
        followAppearance(manager)
        manager.once('closed', () => {
          manager = null
          if (!win.isDestroyed()) win.webContents.send('adb:manager', { kind: 'closed' })
        })
      } else {
        if (manager.isMinimized()) manager.restore()
        manager.show()
        manager.focus()
      }
      return
    }
    if (action === 'refreshManager') {
      getWindow()?.webContents.send('adb:manager', { kind: 'refresh' })
      return
    }
    if (action === 'devices') {
      let generation = scanGeneration
      try {
        await ensureProgram()
        generation = ++scanGeneration
        const current = path
        await checkServer(protocol)
        if (generation !== scanGeneration) throw Error('设备列表请求已过期')
        const list = devices((await run(current, ['devices', '-l'])).toString())
        if (current !== path) throw Error('ADB 已切换')
        if (generation !== scanGeneration) throw Error('设备列表请求已过期')
        updateDevices(list)
        manager?.webContents.send('adb:device-list', { devices: list })
        return { path, devices: list }
      } catch (error) {
        if (generation === scanGeneration) {
          updateDevices([])
          manager?.webContents.send('adb:device-list', { devices: [], error: String(error) })
        }
        throw error
      }
    }
    if (action === 'cancelQrPair') {
      if (pairing?.id === arg) cancelPairing(win)
      return
    }
    if (action === 'qrPair') {
      if (!arg || arg.length > 64) throw Error('无效的配对请求')
      if (pairing) throw Error('已有窗口正在扫码配对，请先关闭该二维码')
      const controller = new AbortController()
      const { signal } = controller
      pairing = { owner: win, id: arg, controller }
      try {
        await ensureProgram()
        const current = path
        await checkServer(protocol)
        signal.throwIfAborted()
        return await pairViaQr(
          async (args, timeout, input) => {
            signal.throwIfAborted()
            if (current !== path || stamp !== executableStamp(current)) throw Error('ADB 已切换，请重试')
            return (await run(current, args, timeout, input, signal)).toString()
          },
          (progress) => {
            if (!signal.aborted) win.webContents.send('adb:qr-pair', arg, progress)
          },
          signal
        )
      } catch (e) {
        if (signal.aborted) throw Error('扫码配对已取消，请重新生成二维码')
        throw e
      } finally {
        if (pairing?.controller === controller) pairing = undefined
      }
    }
    if (action === 'connect') {
      const addr = arg.match(/^([a-zA-Z0-9][\w.-]*|\[[\da-fA-F:]+\]):(\d+)$/)
      if (!addr) throw Error('请输入 IP 地址和端口，例如 192.168.1.10:5555')
      tcp(addr[2])
      if (value && !/^\d{6}$/.test(value)) throw Error('请输入六位配对码')
      const current = path
      await checkServer(protocol)
      if (current !== path) throw Error('ADB 已切换，请重试')
      const reply = (
        await run(current, [value ? 'pair' : 'connect', arg], 30000, value ? value + '\n' : undefined)
      )
        .toString()
        .trim()
      if (/failed|cannot|unable|error/i.test(reply)) throw Error(reply)
      return reply
    }
    if (action === 'disconnect') {
      if (!states.has(serial) || !/:\d+$|_adb-tls-connect\._tcp/.test(serial)) throw Error('请选择无线设备')
      if (states.get(serial)?.state === 'device') await target(serial).verifyTarget()
      const response = (await run(path, ['disconnect', serial])).toString().trim()
      casts.close(serial)
      forget(serial)
      return response
    }
    if (action === 'revealDownload') return revealDownload(serial, arg)
    if (action === 'recordings') return recordings()
    if (action === 'perfHistory') return perf.history.list()
    if (action === 'perfRead') return perf.history.read(arg)
    if (action === 'perfRemove') {
      await perf.history.remove(arg)
      return '已删除记录'
    }
    if (action === 'captureHistory') return captureHistory()
    if (action === 'revealCapture') return revealCapture(serial, arg)
    const notifyLibrary = () => {
      if (!win.isDestroyed())
        win.webContents.send('adb:recording', { state: 'library', clips: captureHistory() })
    }
    if (action === 'closeMedia') {
      closeMedia(arg, serial)
      if (arg.startsWith('hitools-media://recording/')) notifyLibrary()
      return ''
    }
    if (action === 'stopRecording') return stopRecording(serial, arg, value === 'cancel')
    if (action === 'saveRecording' || action === 'saveCapture')
      return saveCapture(win, serial, arg).finally(notifyLibrary)
    const session = states.get(serial)
    const confirm = deviceConfirmation(win, serial)
    const opening = action === 'openCast' || action === 'openEmbedded'
    const adb = target(serial, action === 'install' || opening)
    if (action === 'perfControl') {
      if (!session?.sessionId || String(session.sessionId) !== listedVersion)
        throw Error('设备已变化，请重新选择')
      const id = session.sessionId
      return perf.control(
        serial,
        adb,
        processList,
        (view) => {
          if (!win.isDestroyed()) win.webContents.send('adb:perf', serial, id, view)
        },
        arg,
        value
      )
    }
    if (opening) {
      if (!session || String(session.sessionId) !== arg) throw Error('设备连接已变化，请重新选择设备')
      const requestId = action === 'openEmbedded' ? ++embeddedRequest : undefined
      const hardware = await adb.verifyCastTarget()
      if (requestId !== undefined && requestId !== embeddedRequest) throw Error('已切换投屏页面')
      const generation = serverGeneration
      // Only a verified hardware match may replace the original transport.
      const resolve = async () => {
        if (generation !== serverGeneration) throw Error('ADB 已切换')
        let current = states.get(serial)
        if (current?.state !== 'device') {
          const live = await deviceAt(path, serial)
          if (generation !== serverGeneration || live?.state !== 'device') throw Error('等待原设备重新连接')
          if (states.get(serial) === current) {
            current = { ...live, sessionId: ++sessionId }
            states.set(serial, current)
          } else current = states.get(serial)
        }
        if (current !== session && !stableCastIdentity(serial, hardware))
          throw Error('无法核对原设备，请关闭投屏后重新选择')
        const bound = target(serial, true)
        if ((await bound.verifyCastTarget()) !== hardware) throw Error('设备身份不符，请重新选择设备')
        return { adb: bound, sessionId: current?.sessionId }
      }
      if (!adb.isCurrent() || win.isDestroyed()) throw Error('设备连接已变化')
      return casts.open(
        win,
        serial,
        session.model,
        hardware,
        resolve,
        action === 'openEmbedded',
        session.sessionId
      )
    }
    if (action === 'recordScreen') {
      const clip = await recordScreen(win, adb, serial, dex, arg, value, session?.sessionId)
      if (win.isDestroyed()) closeMedia(clip.url)
      else notifyLibrary()
      return clip
    }
    // Transport IDs can be reused before the next device scan. Local-only
    // operations need no probe. Key and font commands verify in mutationShell.
    if (!['transfers', 'savePng', 'copyPng', 'key', 'font'].includes(action)) await adb.verifyTarget()
    const transfers = fileTransfers(win, serial, adb, confirm)
    async function processList(user: string, monitor = false, uids?: Record<string, string>) {
      const owners = adb.shell('pm list packages -U --user ' + user).catch(() => '')
      if (monitor) {
        const output = await adb.shell(topCommand).catch(() => '')
        const rows = processes(output, await owners, user, true)
        if (rows.length) return rows
      }
      // Logs and force-stop checks only need a lightweight, UID-bearing snapshot.
      const ps = await adb.shell('ps -A -o PID,UID,USER,RSS,TIME,NAME').catch((error) => {
        if (!monitor) throw error
        return ''
      })
      const packages = await owners
      if (uids) {
        // Only a unique package may stand in for a short-lived or newly started PID.
        for (const match of packages.matchAll(/^package:(\S+)\s+uid:(\d+)\s*$/gm)) {
          const [, pkg, uid] = match
          if (packageId.test(pkg) && Math.floor(+uid / 100000) === +user)
            uids[uid] = uid in uids && uids[uid] !== pkg ? '' : pkg
        }
      }
      const rows = processes(ps, packages, user)
      if (!monitor) return rows
      const legacy = processes(await adb.shell('top -n 1').catch(() => ''), await owners, user, true)
      if (!rows.length && !legacy.length) throw Error('无法读取设备进程列表')
      if (!rows.length) return legacy
      const usage = new Map(legacy.map((row) => [row.pid, row]))
      for (const row of rows) {
        const sample = usage.get(row.pid)
        if (sample?.name === row.name) row.cpu = sample.cpu
      }
      return rows
    }
    switch (action) {
      case 'selectDevice': {
        const owner = getWindow()
        if (!owner) throw Error('主窗口已关闭')
        owner.webContents.send('adb:manager', { kind: 'select', serial })
        if (owner.isMinimized()) owner.restore()
        owner.show()
        owner.focus()
        return
      }
      case 'deviceInfo':
        return deviceInfo(adb)
      case 'wirelessMode': {
        if (/^emulator-|:|_adb-tls-connect\._tcp/.test(serial)) throw Error('请选择通过 USB 连接的设备')
        const generation = serverGeneration
        return wirelessMode(
          adb,
          path,
          confirm,
          () => generation === serverGeneration,
          () => !win.isDestroyed()
        )
      }
      case 'rootMode': {
        const original = path
        const result = await rootMode(adb, async (message) => (await confirm(message)) && original === path)
        if (result) closePackages(serial)
        return result
      }
      case 'overview':
        return overview(await adb.shell(overviewCommand), serial)
      case 'quickSetting': {
        const match = typeof listedVersion === 'string' && listedVersion.match(/^(\d+):(\d+)$/)
        if (!match || !session?.sessionId || String(session.sessionId) !== match[1])
          throw Error('设备连接已变化，请刷新概览')
        const user = match[2]
        return changeQuickSetting(arg, value, user, (cmd) => adb.packageShell(cmd, user))
      }
      case 'key':
        if (!['3', '4', '19', '20', '21', '22', '23', '24', '25', '26', '187'].includes(arg))
          throw Error('不支持的按键')
        return adb.mutationShell('input keyevent ' + arg)
      case 'font': {
        const scale = Number(arg)
        if (!/^\d+(?:\.\d+)?$/.test(arg) || scale < 0.5 || scale > 2) throw Error('缩放范围为 0.5–2')
        return adb.mutationShell('settings put system font_scale ' + scale)
      }
      case 'ports': {
        if (arg && arg !== 'forward' && arg !== 'reverse') throw Error('无效方向')
        const rows = await Promise.all(
          (arg ? [arg] : ['forward', 'reverse']).map(async (direction) => {
            const list = await adb.text([direction, '--list'])
            return list.split(/\r?\n/).flatMap((line) => {
              const [id, a, b] = line.split(/\s+/)
              return (direction === 'reverse' || id === serial) &&
                a?.startsWith('tcp:') &&
                b?.startsWith('tcp:')
                ? [direction + ' ' + a.slice(4) + ' ' + b.slice(4)]
                : []
            })
          })
        )
        return rows.flat()
      }
      case 'mapPort':
      case 'unmapPort': {
        if (arg !== 'forward' && arg !== 'reverse') throw Error('无效方向')
        const [from, to] = value.split(' ')
        return adb.text([
          arg,
          ...(action === 'mapPort' ? ['--no-rebind', tcp(from), tcp(to)] : ['--remove', tcp(from)])
        ])
      }
      case 'transfers':
        return transferHistory(serial)
      case 'files':
        return listFiles(adb, arg)
      case 'mkdir':
        return adb.mutateFile(arg, 'mkdir ' + quote(child(arg, value)))
      case 'rename': {
        const path = remotePath(arg)
        const source = quote(path)
        const dest = quote(child(posix.dirname(path), value))
        // mv -n can exit successfully without moving anything. -T prevents moving into a new directory.
        return adb.mutateFile(
          path,
          `if [ -e ${dest} ] || [ -L ${dest} ]; then echo 文件已存在; exit 1; fi; ` +
            fileVersionGuard(path, listedVersion) +
            `mv -T -n ${source} ${dest} && ` +
            `{ if [ -e ${source} ] || [ -L ${source} ]; then echo 文件已存在，请刷新后重试; exit 1; fi; }`
        )
      }
      case 'delete':
        return transfers.remove(remotePath(arg), value)
      case 'preview': {
        const path = remotePath(arg)
        const before = await sourceVersion(adb, path, listedVersion)
        const result = await adb.preview(path)
        await sourceVersion(adb, path, before)
        await adb.verifyTarget()
        return result
      }
      case 'media':
        return mediaUrl(adb, serial, remotePath(arg), listedVersion)
      case 'openFile':
        return transfers.open(remotePath(arg), value === '' ? undefined : Number(value), listedVersion)
      case 'pullFolder':
        return transfers.folder(remotePath(arg), listedVersion)
      case 'pull':
        return transfers.download(
          remotePath(arg),
          posix.basename(arg),
          value === '' ? undefined : Number(value),
          listedVersion
        )
      case 'push': {
        const files =
          dropped ??
          (
            await dialog.showOpenDialog(win, {
              properties: [
                'openFile',
                'multiSelections',
                ...(process.platform === 'darwin' ? ['openDirectory' as const] : [])
              ],
              title: '上传文件或文件夹'
            })
          ).filePaths
        return files.length ? transfers.upload(arg, files) : ''
      }
      case 'install': {
        const options = installOptions(arg)
        await adb.checkUser(value)
        const files =
          dropped ??
          (
            await dialog.showOpenDialog(win, {
              properties: ['openFile', 'multiSelections'],
              title: '安装 APK',
              filters: options.split
                ? [{ name: '同一应用的主包和分包', extensions: ['apk'] }]
                : [{ name: 'APK / APKS', extensions: ['apk', 'apks'] }]
            })
          ).filePaths
        return installApks(
          adb,
          value,
          files,
          (name, index) => {
            if (win.isDestroyed()) throw Error('窗口已关闭')
            win.webContents.send('adb:package-progress', {
              serial,
              user: value,
              operation: '安装',
              name,
              index,
              total: options.split ? 1 : files.length
            })
          },
          options
        )
      }
      case 'scanApps': {
        if (!session?.sessionId) throw Error('设备连接已变化')
        const user = await adb.currentUser()
        const list = await serviceFor(serial, adb).read(
          'all',
          user,
          cachedPackages(serial, user) ?? new Map()
        )
        await adb.checkUser(user)
        const rows = list.map(({ id, key, label, version, system, icon, defaultIcon }) => ({
          id,
          key,
          label,
          version,
          system,
          icon: defaultIcon ? undefined : icon
        }))
        scanLists.set(serial, { user, ids: new Map(rows.map((r) => [r.id, r.key])) })
        const deviceKey = createHash('sha256')
          .update(JSON.stringify([serial, session.hardware, session.model, user]))
          .digest('hex')
        return { user, deviceKey, sessionId: session.sessionId, rows }
      }
      case 'scanFeatures':
      case 'scanCheck': {
        const list = scanLists.get(serial)
        if (
          !list ||
          !session ||
          String(session.sessionId) !== listedVersion ||
          list.user !== arg ||
          (await adb.currentUser()) !== arg
        )
          throw Error('设备或 Android 用户已变化，请重新扫描')
        if (action === 'scanFeatures') {
          if (value.length > 8192) throw Error('快速扫描请求过长')
          const ids = JSON.parse(value)
          if (
            !Array.isArray(ids) ||
            !ids.length ||
            ids.length > 8 ||
            new Set(ids).size !== ids.length ||
            !ids.every((id) => typeof id === 'string' && packageId.test(id) && list.ids.has(id))
          )
            throw Error('无效的快速扫描应用列表')
          const rows = await serviceFor(serial, adb).features(arg, ids, list.ids)
          await adb.checkUser(arg)
          if (scanLists.get(serial) !== list) throw Error('应用列表已变化，请重新扫描')
          return rows
        }
        if (!value) return ''
        // Restricted phones may supply only package IDs. Validate every split
        // before reusing a result when there is no package-manager revision.
        if (!list.ids.has(value)) throw Error('应用列表已变化')
        assertPackage(value)
        const paths = await adb.apks(value, arg)
        const versions = await apkVersions(adb, paths)
        return createHash('sha256')
          .update(JSON.stringify([paths, versions]))
          .digest('hex')
      }
      case 'appUser':
        return adb.currentUser()
      case 'app':
        assertPackage(arg)
        await adb.checkUser(value)
        return readPackage(adb, serial, value, arg)
      case 'processApps':
      case 'apps': {
        const service = serviceFor(serial, adb)
        const user = await adb.currentUser()
        const cached = cachedPackages(serial, user) ?? new Map<string, Package>()
        const rows = await service.read(
          action === 'processApps' || arg === 'all' ? 'all' : 'user',
          user,
          cached,
          value
            ? (batch) => {
                if (!win.isDestroyed())
                  win.webContents.send('adb:apps-batch', { serial, user, requestId: value, rows: batch })
              }
            : undefined
        )
        if ((await adb.currentUser()) !== user) throw Error('Android 用户已切换，请刷新列表后重试')
        if (services.get(serial) !== service) throw Error('设备连接已变化')
        // A process refresh must not replace the inventory bound to a confirmed batch.
        if (action === 'processApps') {
          const current = cachedPackages(serial, user)
          if (current) {
            for (const row of rows) if (row.system && !current.has(row.id)) current.set(row.id, row)
            return { user, rows }
          }
        }
        const packages = new Map(rows.map((row) => [row.id, row]))
        // A user-only scan cannot tell us which system packages have disappeared.
        if (action === 'apps' && arg !== 'all') {
          for (const [id, row] of cached) if (row.system && !packages.has(id)) packages.set(id, row)
        }
        if (session && action === 'apps') session.packageRevision = (session.packageRevision ?? 0) + 1
        inventories.set(serial, { user, packages })
        return { user, rows }
      }
      case 'appTools':
      case 'appSettings':
      case 'grantPermission':
      case 'revokePermission':
      case 'startActivity':
      case 'deepLink':
        return appTool(adb, serviceFor(serial, adb).tools, action, arg, value)
      case 'appInfo':
        assertPackage(arg)
        return adb.shell('dumpsys package ' + arg, 45000)
      case 'exportApk':
        return exportApk(win, adb, transfers, serial, value, arg)
      case 'launch': {
        assertPackage(arg)
        await adb.checkUser(value)
        return applyPackageAction(adb, action, value, arg)
      }
      case 'processInfo':
      case 'launchProcess':
      case 'restartProcess':
      case 'endProcess':
      case 'stopProcess': {
        const user = value
        async function selectedProcess() {
          await adb.checkUser(user)
          const row = (await processList(user)).find((p) => p.identity === arg)
          if (!row) throw Error('进程已退出或归属已变化，请刷新进程列表')
          return row
        }
        const row = await selectedProcess()
        if (action === 'processInfo') return processInfo(adb, user, row)
        const pkg = row.pkg
        if (!pkg) throw Error('无法核实进程所属应用')
        if (action === 'launchProcess') return applyPackageAction(adb, 'launch', user, pkg)
        const restart = action === 'restartProcess'
        const signal = action === 'endProcess' ? await signalAccess(adb, user, row) : undefined
        if (action === 'endProcess' && !signal) throw Error('无权结束此进程或无法核实进程启动时间')
        const warning = signal
          ? '仅向 ' + row.name + '（PID ' + row.pid + '）发送结束信号？应用可能自动重启此进程。'
          : (restart ? '重启 ' : '强制停止 ') + pkg + '？这将停止该应用的所有进程。'
        const system = cachedPackages(serial, user)?.get(pkg)?.system
        if (!(await confirm(warning + (system ? '这是系统应用，操作可能影响设备正常运行。' : ''), user)))
          return ''
        if (restart && !(await launcher(adb, user, pkg)))
          throw Error('此应用没有可启动的桌面入口，已取消重启')
        if ((await selectedProcess()).pkg !== pkg) throw Error('进程归属已变化，请刷新进程列表')
        await adb.checkUser(user)
        if (signal) {
          await adb.packageShell(signal, user)
          return '已向 PID ' + row.pid + ' 发送结束信号'
        }
        const result = await applyPackageAction(adb, 'stop', user, pkg)
        if (!restart) return result
        try {
          await adb.checkUser(user)
          return await applyPackageAction(adb, 'launch', user, pkg)
        } catch (error) {
          throw Error('应用已停止，但启动失败。' + String(error))
        }
      }
      case 'stop':
      case 'clear':
      case 'uninstall':
      case 'thaw':
      case 'enable':
      case 'disable': {
        const user = value
        const command = action
        await adb.checkUser(user)
        const pkg = arg
        assertPackage(pkg)
        const warning = {
          clear: '清空应用数据',
          uninstall: '卸载',
          disable: '禁用',
          thaw: '通过手机桌面入口解冻并启动',
          stop: '强制停止',
          enable: ''
        }[command]
        if (warning) {
          const system = cachedPackages(serial, user)?.get(pkg)?.system
          if (
            !(await confirm(
              warning + ' ' + pkg + '？' + (system ? '这是系统应用，操作可能影响设备正常运行。' : ''),
              user
            ))
          )
            return ''
          await adb.checkUser(user)
        }
        if (command === 'enable' || command === 'disable' || command === 'thaw')
          return changePackageState(
            win,
            adb,
            serial,
            user,
            pkg,
            command,
            () => states.get(serial) === session
          )
        const result = await applyPackageAction(adb, command, user, pkg)
        if (command === 'clear' && states.get(serial) === session)
          clearCachedUsage(cachedPackages(serial, user), pkg)
        return result
      }
      case 'logForeground': {
        const sample = metrics(await adb.shell(metricsFor(false, false, false, true), 3500))
        return { user: sample.user, pkg: sample.foreground }
      }
      case 'processes': {
        const user = await adb.currentUser()
        const uids = arg === 'logs' ? {} : undefined
        return {
          user,
          uids,
          rows: await processList(user, arg === 'top', uids),
          packageRevision: session?.packageRevision ?? 0
        }
      }
      case 'sample':
        return adb.sample()
      case 'layout':
        return readLayout(serial, () => adb.layout(dex))
      case 'textStyle':
        return readLayout(serial, () => adb.textStyle(dex, arg))
      case 'screenshot': {
        const result = await adb.capture(arg === 'layout')
        if (arg !== 'history' || win !== getWindow() || win.isDestroyed()) return result
        const bytes = Buffer.from(result.image.split(',')[1], 'base64')
        if (bytes.length < 24) throw Error('截图数据不完整')
        const historyUrl = retainScreenshot(serial, bytes)
        notifyLibrary()
        return { ...result, historyUrl }
      }
      case 'copyPng':
      case 'savePng': {
        const bytes = Buffer.from(arg.replace(/^data:image\/png;base64,/, ''), 'base64')
        if (!isPng(bytes)) throw Error('无效的截图')
        if (action === 'copyPng') {
          if (!win.isFocused()) throw Error('请在当前窗口复制截图')
          await clipboard.write([
            new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })
          ])
          return '截图已复制'
        }
        return saveCapture(win, serial, value, bytes).finally(notifyLibrary)
      }
      case 'clearLogs':
        if (!(await confirm('清空设备日志缓冲区？'))) return ''
        await adb.mutationShell('logcat -c')
        return '已清空设备日志'
      default:
        throw Error('不支持的 ADB 请求')
    }
  }
  function valid(e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
    const win = getWindow()
    return win && e.senderFrame === win.webContents.mainFrame ? win : null
  }
  ipcMain.handle('adb:apk-read', (event, id: string, source?: InstalledApp) => {
    const win = valid(event)
    if (!win || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw Error('无效的分析请求')
    if (!source) return scanReader.owns(id) ? scanReader.next(id) : apkReader.next(id)
    const { serial, sessionId, user, pkg } = source
    const stats = source.origin === 'stats'
    const scan = scanLists.get(serial)
    const allowed = stats ? scan?.user === user && scan.ids.has(pkg) : cachedPackages(serial, user)?.has(pkg)
    if (!Number.isSafeInteger(sessionId) || states.get(serial)?.sessionId !== sessionId || !allowed)
      throw Error('设备或应用列表已变化，请重新选择应用')
    assertPackage(pkg)
    return (stats ? scanReader : apkReader).start(id, source, target(serial, true), (stage) => {
      if (!win.isDestroyed()) win.webContents.send('adb:apk-progress', id, stage)
    })
  })
  ipcMain.on('adb:apk-cancel', (event, id: string) => {
    if (valid(event) && typeof id === 'string') {
      apkReader.cancel(id)
      scanReader.cancel(id)
    }
  })
  ipcMain.handle(
    'adb:files',
    (e, serial: string, action: 'download' | 'delete', path: string, files: FileTarget[]) => {
      const win = valid(e)
      if (
        !win ||
        typeof serial !== 'string' ||
        typeof path !== 'string' ||
        !['delete', 'download'].includes(action)
      )
        throw Error('无效的文件操作')
      const adb = target(serial, true)
      return fileTransfers(win, serial, adb, deviceConfirmation(win, serial)).batch(action, path, files)
    }
  )
  ipcMain.handle('adb:packages', (e, serial: string, user: string, action: PackageAction, ids: string[]) => {
    const win = valid(e)
    const inventory = cachedPackages(serial, user)
    if (!win || !inventory || typeof action !== 'string') throw Error('请刷新应用列表后重试')
    const adb = target(serial, true)
    const transfers = fileTransfers(win, serial, adb, async () => false)
    const current = () => cachedPackages(serial, user) === inventory
    return runPackageBatch(
      win,
      serial,
      adb,
      (pkg, folder) => exportApk(win, adb, transfers, serial, user, pkg, folder),
      (pkg, command) => changePackageState(win, adb, serial, user, pkg, command, current),
      user,
      action,
      ids,
      inventory,
      current
    )
  })
  ipcMain.handle('adb:install-drop', (e, serial: string, user: string, files: string[], options = '') => {
    const win = valid(e)
    if (
      !win ||
      !Array.isArray(files) ||
      !files.length ||
      !files.every((file) => typeof file === 'string' && file)
    )
      throw Error('请从访达拖入本地 APK 文件')
    return request(win, serial, 'install', options, user, { dropped: files })
  })
  ipcMain.handle('adb:drop', (e, serial: string, folder: string, files: string[]) => {
    const win = valid(e)
    if (!win || !Array.isArray(files) || !files.every((file) => typeof file === 'string' && file))
      throw Error('无效的拖放文件')
    return request(win, serial, 'push', folder, '', { dropped: files })
  })
  ipcMain.handle(
    'adb:run',
    (e, serial: string, action: AdbAction, arg?: string, value?: string, listedVersion?: string) => {
      if (manager && e.senderFrame === manager.webContents.mainFrame) {
        if (
          ![
            'connect',
            'qrPair',
            'cancelQrPair',
            'disconnect',
            'deviceInfo',
            'screenshot',
            'wirelessMode',
            'restartAdb',
            'refreshManager',
            'selectDevice'
          ].includes(action)
        )
          throw Error('Invalid manager action')
        return request(manager, serial, action, arg, value)
      }
      const win = valid(e)
      if (!win || ['refreshManager', 'selectDevice', 'wirelessMode', 'deviceInfo'].includes(action))
        throw Error('Invalid sender')
      return request(win, serial, action, arg, value, { listedVersion })
    }
  )
  ipcMain.on('adb:start', (e, serial: string, kind: StreamKind, id: string, since?: string) => {
    const win = valid(e)
    if (!win || !['shell', 'logcat'].includes(kind) || typeof id !== 'string' || streams.has(id)) return
    function send(text: string, ended = false, entries?: LogcatEntry[]) {
      if (!win?.isDestroyed()) win?.webContents.send('adb:stream', { id, text, ended, entries })
    }
    try {
      if (streams.size >= 8) throw Error('请先关闭其他终端')
      const adb = target(serial)
      function output(text: string, ended = false, entries?: LogcatEntry[]) {
        if (streams.get(id) !== stream) return
        if (ended) streams.delete(id)
        send(text, ended, entries)
      }
      if (since !== undefined && (typeof since !== 'string' || !/^\d{1,10}\.\d{9}$/.test(since)))
        throw Error('无效的日志时间')
      const cli = () => cliStream(adb.stream(kind, since), output, kind)
      const { ADB_SERVER_SOCKET, ANDROID_ADB_SERVER_ADDRESS, ANDROID_ADB_SERVER_PORT } = process.env
      const local =
        options.mode !== 'custom' &&
        !ADB_SERVER_SOCKET &&
        !ANDROID_ADB_SERVER_ADDRESS &&
        !ANDROID_ADB_SERVER_PORT
      const guarded = (open: () => Stream) =>
        verifiedStream(adb.verifyTarget, open, (error) => output(String(error), true))
      const stream: Stream = guarded(() =>
        kind === 'shell' && local
          ? deviceShell(serial, output, () => guarded(cli), states.get(serial)?.transportId)
          : cli()
      )
      streams.set(id, Object.assign(stream, { serial }))
    } catch (err) {
      send(String(err), true)
    }
  })
  ipcMain.on('adb:input', (e, id: string, text: string) => {
    if (valid(e) && typeof text === 'string' && text.length < 1048576) streams.get(id)?.write(text)
  })
  ipcMain.on('adb:resize', (e, id: string, cols: number, rows: number) => {
    if (valid(e) && [cols, rows].every((n) => Number.isInteger(n) && n > 0 && n <= 10000))
      streams.get(id)?.resize?.(cols, rows)
  })
  ipcMain.on('adb:stop', (e, id: string) => {
    if (valid(e)) stop(id)
  })
  return {
    deviceBusy: () => recordingInProgress() || savingCapture() || casts.active() || transferring(),
    setAppearance
  }
}
