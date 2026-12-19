import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { basename, join, dirname, posix } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { constants, copyFile, link, lstat, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { atomicWrite } from '../atomic'
import {
  child,
  devices,
  directoryCommand,
  entries,
  overview,
  overviewCommand,
  packageId,
  processes,
  quote,
  remotePath
} from './protocol'
import { client, defaultAdb, isPng, run } from './client'
import type { AdbAction, AdbResults, StreamKind } from '../../shared/adb'

const appCommands = {
  stop: 'am force-stop',
  enable: 'pm enable',
  disable: 'pm disable-user',
  clear: 'pm clear',
  uninstall: 'pm uninstall'
}
function tcp(port: string) {
  if (!/^\d{1,5}$/.test(port) || +port > 65535 || +port === 0) throw Error('端口范围为 1–65535')
  return 'tcp:' + port
}
function assertPackage(name: string) {
  if (!packageId.test(name)) throw Error('无效的包名')
}

async function downloadVersion(path: string) {
  try {
    const stat = await lstat(path, { bigint: true })
    if (!stat.isFile()) throw Error('请选择普通文件')
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function commitDownload(temp: string, dest: string, version?: string) {
  const conflict = '目标文件已变化，请重新选择保存位置'
  if (version !== undefined) {
    if ((await downloadVersion(dest)) !== version) throw Error(conflict)
    await rename(temp, dest)
    return
  }
  // Publish a new file exclusively, even if another writer finishes during the pull.
  try {
    await link(temp, dest)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') throw Error(conflict)
    if (code !== 'ENOTSUP' && code !== 'EPERM' && code !== 'ENOSYS') throw error
    // Some removable volumes do not support hard links.
    await copyFile(temp, dest, constants.COPYFILE_EXCL)
  }
}

export function installAdb(getWindow: () => BrowserWindow | null) {
  const config = join(app.getPath('userData'), 'adb-path.txt')
  let path = defaultAdb()
  try {
    const saved = readFileSync(config, 'utf8').trim()
    if (/^adb(\.exe)?$/i.test(basename(saved))) path = saved
  } catch {}
  let scanGeneration = 0
  let states = new Map<string, string>()
  const streams = new Map<string, ChildProcessWithoutNullStreams>()
  function stop(id: string) {
    const proc = streams.get(id)
    streams.delete(id)
    proc?.kill()
  }
  function reset() {
    scanGeneration++
    states.clear()
    for (const id of streams.keys()) stop(id)
  }
  app.on('before-quit', reset)
  app.on('browser-window-created', (_, win) => {
    win.on('closed', reset)
    win.webContents.on('did-start-loading', reset)
    win.webContents.on('render-process-gone', reset)
  })
  function target(serial: string) {
    if (states.get(serial) !== 'device') throw Error('设备未连接，请刷新设备列表')
    return client(path, serial)
  }

  async function request(
    win: BrowserWindow,
    serial: string,
    action: AdbAction,
    arg = '',
    value = ''
  ): Promise<AdbResults[AdbAction]> {
    if (typeof arg !== 'string' || typeof value !== 'string' || typeof serial !== 'string')
      throw Error('参数无效')
    if (action === 'choose') {
      let next = defaultAdb()
      if (arg !== 'auto') {
        const choice = await dialog.showOpenDialog(win, {
          title: '选择 Android SDK 的 adb 程序',
          properties: ['openFile']
        })
        if (choice.canceled) return false
        next = choice.filePaths[0]
        if (!/^adb(\.exe)?$/i.test(basename(next))) throw Error('请选择 adb 或 adb.exe')
      }
      const version = await run(next, ['version'])
      if (!version.toString().includes('Android Debug Bridge')) throw Error('ADB 版本检测失败')
      writeFileSync(config, arg === 'auto' ? '' : next, { mode: 0o600 })
      reset()
      path = next
      return true
    }
    if (action === 'devices') {
      const generation = ++scanGeneration
      const current = path
      const list = devices((await run(current, ['devices', '-l'])).toString())
      if (current !== path) throw Error('ADB 已切换')
      if (generation !== scanGeneration) throw Error('设备列表请求已过期')
      states = new Map(list.map((device) => [device.serial, device.state]))
      return { path, devices: list }
    }
    if (action === 'connect') {
      const addr = arg.match(/^([a-zA-Z0-9][\w.-]*|\[[\da-fA-F:]+\]):(\d+)$/)
      if (!addr) throw Error('请输入 IP 地址和端口，例如 192.168.1.10:5555')
      tcp(addr[2])
      if (value && !/^\d{6}$/.test(value)) throw Error('请输入六位配对码')
      const reply = (
        await run(path, [value ? 'pair' : 'connect', arg], 30000, value ? value + '\n' : undefined)
      )
        .toString()
        .trim()
      if (/failed|cannot|unable|error/i.test(reply)) throw Error(reply)
      return reply
    }
    if (action === 'disconnect') {
      if (!states.has(serial) || !/:\d+$|_adb-tls-connect\._tcp/.test(serial)) throw Error('请选择无线设备')
      return (await run(path, ['disconnect', serial])).toString().trim()
    }
    const adb = target(serial)
    async function confirm(message: string, user?: string) {
      const answer = await dialog.showMessageBox(win, {
        type: 'warning',
        message,
        detail: '设备  ' + serial + (user ? '　Android 用户 ' + user : ''),
        buttons: ['继续', '取消'],
        cancelId: 1,
        defaultId: 1
      })
      return answer.response === 0 && states.get(serial) === 'device'
    }
    async function download(remote: string, name: string) {
      const choice = await dialog.showSaveDialog(win, { defaultPath: basename(name) })
      if (choice.canceled) return ''
      const version = await downloadVersion(choice.filePath)
      const temp = join(dirname(choice.filePath), '.hitools-' + randomUUID() + '.tmp')
      try {
        await adb.text(['pull', remote, temp], 300000)
        await commitDownload(temp, choice.filePath, version)
        return '已保存 ' + basename(choice.filePath)
      } finally {
        await rm(temp, { force: true, recursive: true })
      }
    }
    async function processList(user: string) {
      const [ps, packages] = await Promise.all([
        adb.shell('ps -A -o PID,UID,USER,RSS,TIME,NAME'),
        // Keep ps available on systems without -U. Unverified rows have no package actions.
        adb.shell('pm list packages -U --user ' + user).catch(() => '')
      ])
      return processes(ps, packages, user)
    }
    switch (action) {
      case 'overview':
        return overview(await adb.shell(overviewCommand))
      case 'key':
        if (!['3', '4', '24', '25', '26', '187'].includes(arg)) throw Error('不支持的按键')
        return adb.shell('input keyevent ' + arg)
      case 'font': {
        const scale = Number(arg)
        if (!/^\d+(?:\.\d+)?$/.test(arg) || scale < 0.5 || scale > 2) throw Error('缩放范围为 0.5–2')
        return adb.shell('settings put system font_scale ' + scale)
      }
      case 'ports': {
        const rows = await Promise.all(
          ['forward', 'reverse'].map(async (direction) => {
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
      case 'files':
        return entries((await adb.bin(['shell', '-T', directoryCommand(arg)])).toString())
      case 'mkdir':
        return adb.shell('mkdir ' + quote(child(arg, value)))
      case 'rename': {
        const dest = quote(child(posix.dirname(remotePath(arg)), value))
        return adb.shell(
          'if [ -e ' +
            dest +
            ' ] || [ -L ' +
            dest +
            ' ]; then echo 文件已存在; exit 1; fi; mv ' +
            quote(remotePath(arg)) +
            ' ' +
            dest
        )
      }
      case 'delete': {
        const file = remotePath(arg)
        if (!(await confirm('永久删除 ' + file + ' 及其全部内容？'))) return ''
        return adb.shell('rm -r ' + quote(file))
      }
      case 'preview':
        return adb.preview(quote(remotePath(arg)))
      case 'pull':
        return download(remotePath(arg), posix.basename(arg))
      case 'push':
      case 'install': {
        const install = action === 'install'
        if (install) await adb.checkUser(value)
        const pick = await dialog.showOpenDialog(win, {
          properties: ['openFile'],
          title: install ? '安装 APK' : '上传文件',
          filters: install ? [{ name: 'APK', extensions: ['apk'] }] : undefined
        })
        if (pick.canceled) return ''
        const file = pick.filePaths[0]
        if (install) {
          await adb.checkUser(value)
          const result = await adb.text(['install', '-r', '--user', value, file], 180000)
          if (!result.includes('Success')) throw Error(result)
          return '安装成功'
        }
        const dest = child(arg, basename(file))
        return adb.upload(file, dest, () => confirm('覆盖 ' + dest + '？'))
      }
      case 'apps': {
        const user = await adb.currentUser()
        const rows = await adb.apps(
          join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'build/apps.dex'),
          arg === 'all',
          user
        )
        await adb.checkUser(user)
        return { user, rows }
      }
      case 'appInfo':
        assertPackage(arg)
        return adb.shell('dumpsys package ' + arg, 45000)
      case 'exportApk':
        assertPackage(arg)
        await adb.checkUser(value)
        return download(await adb.apk(arg, value), arg + '.apk')
      case 'launch': {
        assertPackage(arg)
        await adb.checkUser(value)
        const intent =
          '--user ' + value + ' -a android.intent.action.MAIN -c android.intent.category.LAUNCHER'
        const output = await adb.shell('cmd package resolve-activity --brief ' + intent + ' -p ' + arg)
        const component = output.split(/\r?\n/).find((line) => line.startsWith(arg + '/'))
        if (!component) throw Error('此应用没有可启动的桌面入口')
        await adb.checkUser(value)
        await adb.shell('am start ' + intent + ' -n ' + quote(component))
        return '已启动 ' + arg
      }
      case 'stopProcess':
      case 'stop':
      case 'clear':
      case 'uninstall':
      case 'enable':
      case 'disable': {
        const user = value
        const command = action === 'stopProcess' ? 'stop' : action
        async function processOwner() {
          const row = (await processList(user)).find((p) => p.identity === arg)
          if (!row?.pkg) throw Error('进程已退出或归属已变化，请刷新进程列表')
          return row.pkg
        }
        await adb.checkUser(user)
        const pkg = action === 'stopProcess' ? await processOwner() : arg
        assertPackage(pkg)
        const warning = {
          clear: '清空应用数据',
          uninstall: '卸载',
          disable: '禁用',
          stop: '强制停止',
          enable: ''
        }[command]
        if (warning) {
          if (!(await confirm(warning + ' ' + pkg + '？', user))) return ''
          if (action === 'stopProcess' && (await processOwner()) !== pkg)
            throw Error('进程归属已变化，请刷新进程列表')
          await adb.checkUser(user)
        }
        const output = await adb.shell(appCommands[command] + ' --user ' + user + ' ' + pkg, 45000)
        if (/Failure|Exception|Error:|No activities found|aborted|Failed/i.test(output))
          throw Error(output.slice(0, 500))
        return '操作成功'
      }
      case 'processes': {
        const user = await adb.currentUser()
        return { user, rows: await processList(user) }
      }
      case 'sample':
        return adb.sample()
      case 'layout':
      case 'screenshot':
        return adb.capture(action === 'layout')
      case 'savePng': {
        const bytes = Buffer.from(arg.replace(/^data:image\/png;base64,/, ''), 'base64')
        if (!isPng(bytes)) throw Error('无效的截图')
        const pick = await dialog.showSaveDialog(win, {
          defaultPath: 'HiTools-' + Date.now() + '.png',
          filters: [{ name: 'PNG', extensions: ['png'] }]
        })
        if (pick.canceled) return ''
        await atomicWrite(pick.filePath, (file) => file.writeFile(bytes))
        return '截图已保存'
      }
      case 'clearLogs':
        if (!(await confirm('清空设备日志缓冲区？'))) return ''
        await adb.text(['logcat', '-c'])
        return '已清空设备日志'
      default:
        throw Error('不支持的 ADB 请求')
    }
  }
  function valid(e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
    const win = getWindow()
    return win && e.senderFrame === win.webContents.mainFrame ? win : null
  }
  ipcMain.handle('adb:run', (e, serial: string, action: AdbAction, arg?: string, value?: string) => {
    const win = valid(e)
    if (!win) throw Error('Invalid sender')
    return request(win, serial, action, arg, value)
  })
  ipcMain.on('adb:start', (e, serial: string, kind: StreamKind, id: string) => {
    const win = valid(e)
    if (!win || !['shell', 'logcat'].includes(kind) || typeof id !== 'string' || streams.has(id)) return
    function send(text: string, ended = false) {
      if (!win?.isDestroyed()) win?.webContents.send('adb:stream', { id, text, ended })
    }
    try {
      if (streams.size >= 8) throw Error('请先关闭其他终端')
      const proc = target(serial).stream(kind)
      streams.set(id, proc)
      const output = (s: string) => {
        if (streams.get(id) === proc) send(s)
      }
      proc.stdout.setEncoding('utf8').on('data', output)
      proc.stderr.setEncoding('utf8').on('data', output)
      proc.stdin.on('error', () => {})
      proc.once('error', (err) => output(err.message))
      proc.once('close', () => {
        if (streams.get(id) !== proc) return
        streams.delete(id)
        send('', true)
      })
    } catch (err) {
      send(String(err), true)
    }
  })
  ipcMain.on('adb:input', (e, id: string, text: string) => {
    if (valid(e) && typeof text === 'string' && text.length < 1048576) streams.get(id)?.stdin.write(text)
  })
  ipcMain.on('adb:stop', (e, id: string) => {
    if (valid(e)) stop(id)
  })
}
