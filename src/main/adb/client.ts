import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { randomUUID } from 'node:crypto'
import { inventory, metrics, metricsCommand, packageId, quote, remotePath } from './protocol.ts'
import type { Package, StreamKind } from '../../shared/adb'

export function defaultAdb() {
  const home = homedir()
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb'
  const sdk = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    join(home, 'Library/Android/sdk'),
    join(home, 'Android/Sdk'),
    join(home, 'AppData/Local/Android/Sdk')
  ]
  const paths = [
    ...sdk.filter(Boolean).map((s) => join(s!, 'platform-tools', exe)),
    ...['/opt/homebrew/bin', '/usr/local/bin'].map((p) => join(p, exe))
  ]
  return paths.find(existsSync) || exe
}

// Never invoke a host shell. Only fixed commands and quoted arguments cross into Android's shell.
export function run(path: string, args: string[], timeout = 15000, input?: string) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      path,
      args,
      { encoding: 'buffer', timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
      (err, out, stderr) => {
        if (!err) return resolve(out)
        const detail = (stderr.toString().trim() || out.toString().trim()).slice(0, 500)
        reject(
          Error(
            err.code === 'ENOENT'
              ? '找不到 ADB，请选择 Android SDK 中的 adb 程序'
              : err.killed
                ? 'ADB 操作超时'
                : detail || 'ADB 执行失败，检查设备连接和调试授权'
          )
        )
      }
    )
    child.stdin?.on('error', () => {}).end(input)
  })
}

export function client(path: string, serial: string) {
  const args = ['-s', serial]
  const bin = (a: string[], timeout?: number, input?: string) => run(path, [...args, ...a], timeout, input)
  const text = async (a: string[], timeout?: number) => (await bin(a, timeout)).toString().trim()
  const shell = (cmd: string, timeout?: number) => text(['shell', '-T', cmd], timeout)
  async function upload(file: string, dest: string, confirm: () => Promise<boolean>) {
    const target = quote(dest)
    const existing = await shell(
      `if [ -d ${target} ]; then echo 同名目录已存在; exit 1; fi; ` +
        `if [ -e ${target} ] || [ -L ${target} ]; then echo exists; fi`
    )
    const overwrite = existing === 'exists'
    if (overwrite && !(await confirm())) return ''

    // A failed push may remove its target. Only rename a complete sibling into place.
    const temp = posix.join(posix.dirname(dest), '.hitools-' + randomUUID() + '.tmp')
    const staged = quote(temp)
    try {
      await text(['push', file, temp], 300000)
      // mv -n may return success when another file appeared during transfer.
      const mode = overwrite ? '-f' : '-n'
      await shell(
        `mv -T ${mode} ${staged} ${target} && ` +
          `{ [ ! -e ${staged} ] || { echo 目标文件已存在，请刷新后重试; exit 1; }; }`
      )
      return '上传完成'
    } catch (error) {
      await shell('rm -f ' + staged).catch(() => {})
      throw error
    }
  }

  async function currentUser() {
    const user = await shell('am get-current-user')
    if (!/^\d+$/.test(user)) throw Error('无法确定当前 Android 用户')
    return user
  }

  async function checkUser(expected: string) {
    if (!expected || expected !== (await currentUser())) throw Error('Android 用户已切换，请刷新列表后重试')
  }

  async function apps(dex: string, system: boolean, user: string): Promise<Package[]> {
    const remote = '/data/local/tmp/hitools-' + randomUUID() + '.dex'
    try {
      await text(['push', dex, remote])
      const cmd =
        "trap 'rm -f " +
        remote +
        "' EXIT; chmod 444 " +
        remote +
        ' && CLASSPATH=' +
        remote +
        ' app_process / dev.hitools.device.Apps ' +
        user +
        ' ' +
        (system ? 'all' : 'user')
      const data = await bin(['shell', '-T', cmd], 60000, '\n')
      return inventory(data.toString(), user)
    } catch {
      await shell('rm -f ' + remote).catch(() => {})
      const list = (flag: string) => shell('pm list packages --user ' + user + ' ' + flag)
      const [ids, builtIn, disabled] = await Promise.all([
        list(system ? '' : '-3'),
        system ? list('-s') : '',
        list('-d')
      ])
      const set = (data: string) => new Set(data.split(/\r?\n/))
      const sys = set(builtIn),
        off = set(disabled)
      return ids
        .split(/\r?\n/)
        .filter((line) => line.startsWith('package:') && packageId.test(line.slice(8)))
        .map((line) => ({ id: line.slice(8), system: sys.has(line), enabled: !off.has(line) }))
    }
  }

  async function sample() {
    const data = metrics(await shell(metricsCommand))
    if (packageId.test(data.foreground)) {
      const gfx = await shell('dumpsys gfxinfo ' + data.foreground + ' | grep "Total frames rendered"').catch(
        () => ''
      )
      const frame = gfx.match(/Total frames rendered:\s*(\d+)/)
      if (frame) data.frames = +frame[1]
    }
    return data
  }
  async function capture(layout: boolean) {
    let xml: string | undefined
    if (layout) {
      const tmp = '/data/local/tmp/hitools-' + randomUUID() + '.xml'
      xml = await shell(
        "trap 'rm -f " + tmp + "' EXIT; uiautomator dump " + tmp + ' >/dev/null && cat ' + tmp,
        30000
      )
      if (!xml.includes('<hierarchy')) throw Error('无法读取布局，请解锁设备并等待界面静止后重试')
    }
    const png = await bin(['exec-out', 'screencap', '-p'])
    if (!isPng(png)) throw Error('无法截取设备屏幕')
    return { image: 'data:image/png;base64,' + png.toString('base64'), xml }
  }

  async function preview(file: string) {
    const data = await bin(['shell', '-T', 'head -c 4194305 ' + file])
    if (data.length > 4194304) throw Error('文件超过 4 MiB，请下载后查看')
    const type = isPng(data)
      ? 'png'
      : data[0] === 255 && data[1] === 216
        ? 'jpeg'
        : data.toString('ascii', 0, 3) === 'GIF'
          ? 'gif'
          : data.toString('ascii', 8, 12) === 'WEBP'
            ? 'webp'
            : null
    if (type) return { image: 'data:image/' + type + ';base64,' + data.toString('base64') }
    if (data.includes(0)) throw Error('二进制文件，请下载后查看')
    return { text: data.toString() }
  }

  function stream(kind: StreamKind) {
    const cmd =
      kind === 'shell' ? ['shell', '-e', 'none', '-tt'] : ['logcat', '-v', 'threadtime', '-T', '300']
    return spawn(path, [...args, ...cmd], { windowsHide: true })
  }
  async function apk(pkg: string, user: string) {
    const source = (await shell('pm path --user ' + user + ' ' + pkg))
      .split(/\r?\n/)
      .find((s) => s.startsWith('package:/') && s.endsWith('.apk'))
    if (!source) throw Error('未找到 APK')
    return remotePath(source.slice(8))
  }
  return { bin, text, shell, upload, currentUser, checkUser, apps, sample, capture, preview, stream, apk }
}
export function isPng(data: Buffer) {
  return data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
}
