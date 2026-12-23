import { app, ipcMain, shell, type BrowserWindow } from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { UpdateAction, UpdateState } from '../shared/appUpdates'
import {
  autoCheckDue,
  downloadUpdate,
  latestUpdate,
  releasesUrl,
  verifyInstaller,
  type Installer
} from './appUpdates'

function reason(error: unknown) {
  if (error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)) return error.message
  if (error instanceof Error && 'code' in error) {
    if (error.code === 'ENOSPC') return '磁盘空间不足，请清理后重试。'
    if (['EPERM', 'EACCES', 'EROFS'].includes(String(error.code))) return '无法写入下载目录，请检查权限。'
  }
  return '更新请求失败，请检查网络后重试。'
}

export function installAppUpdates(
  getWindow: () => BrowserWindow | null,
  profile: string,
  enabled: () => boolean,
  deviceBusy: () => boolean
) {
  const file = join(profile, 'app-updates.json')
  let last = 0,
    skipped = ''
  let state: UpdateState = { phase: 'idle', checked: 0 }
  let installer: Installer | undefined
  let download: AbortController | undefined
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (Number.isSafeInteger(data.last)) last = data.last
    if (Number.isSafeInteger(data.checked) && data.checked > 0) state.checked = data.checked
    if (typeof data.skipped === 'string') skipped = data.skipped
  } catch {
    /* First launch or damaged history. */
  }
  function persist() {
    try {
      writeFileSync(file + '.tmp', JSON.stringify({ last, skipped, checked: state.checked }), { mode: 0o600 })
      renameSync(file + '.tmp', file)
      return true
    } catch {
      return false
    }
  }
  function set(next: UpdateState) {
    state = next
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send('updates:state', state)
    return state
  }
  async function check(auto: boolean) {
    if (download || state.phase === 'opening' || state.phase === 'checking' || (auto && installer))
      return state
    last = Date.now()
    persist()
    const previous = state
    set({ phase: 'checking', checked: state.checked })
    try {
      const arch = process.platform === 'darwin' && app.runningUnderARM64Translation ? 'arm64' : process.arch
      const release = await latestUpdate(app.getVersion(), process.platform, arch)
      const checked = Date.now()
      if (!release || (auto && (release.version === skipped || !enabled()))) {
        installer = undefined
        set({ phase: release ? 'idle' : 'current', checked })
      } else {
        if (
          release.name !== previous.release?.name ||
          release.digest !== previous.release?.digest ||
          release.size !== previous.release?.size
        )
          installer = undefined
        set({ phase: installer ? 'ready' : 'available', release, checked, remind: auto && !deviceBusy() })
      }
      persist()
    } catch (error) {
      if (auto) set({ ...previous, remind: false })
      else
        set({
          ...(installer ? previous : { phase: 'idle' as const, checked: previous.checked }),
          checkError: reason(error)
        })
    }
    return state
  }
  async function run(action: UpdateAction) {
    if (action === 'status') return state
    if (action === 'releases') {
      await shell.openExternal(releasesUrl + '/latest')
      return state
    }
    if (action === 'check') return check(false)
    if (action === 'cancel') {
      download?.abort()
      return state
    }
    const { release, phase, checked } = state
    if (!release || phase === 'opening' || download) return state
    if (action === 'skip' || action === 'later') {
      if (action === 'skip' || skipped === release.version) {
        skipped = action === 'skip' ? release.version : ''
        if (!persist()) return set({ ...state, error: '无法保存提醒设置。' })
      }
      if (installer) return set({ ...state, remind: false, error: undefined })
      return set({ phase: 'idle', checked })
    }
    if (action === 'download' && phase === 'available') {
      const controller = new AbortController()
      download = controller
      set({ phase: 'downloading', release, percent: 0, checked })
      try {
        installer = await downloadUpdate(release, app.getPath('downloads'), controller.signal, (done) => {
          const percent = Math.floor((100 * done) / release.size)
          if (percent !== state.percent) set({ ...state, percent })
        })
        return set({ phase: 'ready', release, checked })
      } catch (error) {
        return set({
          phase: 'available',
          release,
          checked,
          error: controller.signal.aborted ? undefined : reason(error)
        })
      } finally {
        download = undefined
      }
    }
    if (action === 'open' && installer && phase === 'ready') {
      set({ phase: 'opening', release, checked })
      try {
        await verifyInstaller(installer)
      } catch {
        installer = undefined
        return set({ phase: 'available', release, checked, error: '安装包已变化或丢失，请重新下载。' })
      }
      if (deviceBusy())
        return set({
          phase: 'ready',
          release,
          checked,
          error: '请先结束投屏、录屏或文件传输，再打开安装包。'
        })
      try {
        if (process.platform === 'linux') shell.showItemInFolder(installer.path)
        else if (await shell.openPath(installer.path)) throw Error()
        return set({ phase: 'ready', release, checked })
      } catch {
        shell.showItemInFolder(installer.path)
        return set({ phase: 'ready', release, checked, error: '请在文件夹中手动打开安装包。' })
      }
    }
    return state
  }
  ipcMain.handle('updates:run', (event, action: UpdateAction) => {
    const win = getWindow()
    if (!win || event.senderFrame !== win.webContents.mainFrame) throw Error('Invalid sender')
    return run(action)
  })
  // Development and test launches never contact GitHub automatically.
  if (app.isPackaged) {
    const tick = () => {
      if (getWindow() && autoCheckDue(enabled(), last)) void check(true)
    }
    setTimeout(tick, 6000).unref()
    setInterval(tick, 60 * 60 * 1000).unref()
  }
  app.on('will-quit', () => download?.abort())
}
