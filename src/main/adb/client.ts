import { execFile, spawn } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { buffer } from 'node:stream/consumers'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import type { BigIntStats } from 'node:fs'
import { posix } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readPerformance } from './performance.ts'
import { markedShell, shellBytes } from './binaryShell.ts'
import { apkPaths, devices, displayGeometry, packageId, quote, remotePath } from './protocol.ts'
import type { NativeTextStyle, Package, StreamKind } from '../../shared/adb'

// Never invoke a host shell. Only fixed commands and quoted arguments cross into Android's shell.
export function run(path: string, args: string[], timeout = 15000, input?: string, signal?: AbortSignal) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      path,
      args,
      { encoding: 'buffer', timeout, signal, windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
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

export async function deviceAt(path: string, serial: string) {
  const list = devices((await run(path, ['devices', '-l'], 3000)).toString())
  const matches = list.filter((d) => d.serial === serial)
  return matches.length === 1 ? matches[0] : undefined
}

export function client(
  path: string,
  serial: string,
  transportId?: string,
  current = () => true,
  identity: { hardware?: string; clearedUsage?: Set<string> } = {},
  invalidate?: () => void
) {
  // A wireless address can be reassigned between scans. Never retry a lost transport by serial.
  function args() {
    if (!current()) throw Error('设备连接已变化，请重新选择设备')
    return transportId ? ['-t', transportId] : ['-s', serial]
  }
  const bin = async (a: string[], timeout?: number, input?: string) =>
    run(path, [...args(), ...a], timeout, input)
  const text = async (a: string[], timeout?: number) => (await bin(a, timeout)).toString().trim()
  let legacyCast = false
  const shellArgs = (cmd: string) => (legacyCast ? ['exec-out', cmd] : ['shell', '-T', cmd])
  const shell = (cmd: string, timeout?: number) => text(shellArgs(cmd), timeout)
  // Pre-shell-v2 devices reject -T before executing the command. Retry only the read-only ID
  // probe, and only on the dedicated cast client. Other ADB operations rely on exit status.
  async function verifyCastTarget() {
    try {
      return await verifyTarget()
    } catch (e) {
      if (!(e instanceof Error) || !e.message.includes('device only supports allocating a pty')) throw e
      legacyCast = true
      return verifyTarget()
    }
  }
  // A restarted ADB server can reassign a transport ID between two UI scans.
  async function liveDevice() {
    const live = await deviceAt(path, serial)
    return current() && live?.state === 'device' ? live : undefined
  }
  async function hardwareSerial() {
    return (await shell('getprop ro.serialno; getprop ro.boot.serialno', 3000)).split(/\r?\n/)[0]
  }
  async function verifyTarget() {
    const live = await liveDevice()
    if (!live || live.transportId !== transportId) {
      invalidate?.()
      throw Error('设备连接已变化，请重新选择设备')
    }
    const hardware = await hardwareSerial()
    if (!current() || (identity.hardware !== undefined && identity.hardware !== hardware)) {
      invalidate?.()
      throw Error('设备身份已变化，请重新连接设备')
    }
    identity.hardware = hardware
    return hardware
  }
  // Only the read-only check following an explicit adbd restart can follow a new ID.
  async function rootUid(): Promise<string> {
    const live = await liveDevice()
    if (!live) throw Error('设备尚未重连')
    const probe = client(path, serial, live.transportId, current)
    const hardware = await probe.hardwareSerial()
    if (hardware !== identity.hardware || (!hardware && live.transportId !== transportId))
      throw Error('无法确认重连设备身份')
    return probe.shell('id -u', 2000)
  }
  // Check the hardware again in the same shell that performs the mutation.
  function deviceGuard() {
    const hardware = identity.hardware
    return hardware
      ? 's=$(getprop ro.serialno); [ -n "$s" ] || s=$(getprop ro.boot.serialno); [ "$s" = ' +
          quote(hardware) +
          ' ] || { echo 设备身份已变化 >&2; exit 1; }; '
      : ''
  }
  async function mutationShell(command: string) {
    await verifyTarget()
    return shell(deviceGuard() + command)
  }
  async function packageShell(command: string, user: string) {
    const userGuard =
      '[ "$(am get-current-user)" = ' + quote(user) + ' ] || { echo Android用户已切换 >&2; exit 1; }; '
    return shell(deviceGuard() + userGuard + command, 45000)
  }
  let rooted: Promise<boolean> | undefined
  async function fileCommand(file: string, cmd: string) {
    const pkg = remotePath(file, true).match(/^\/data\/data\/([^/]+)/)?.[1]
    if (!pkg) return cmd
    if (!packageId.test(pkg)) throw Error('无效的应用目录')
    rooted ??= shell('id -u').then((uid) => uid === '0')
    if (await rooted) return cmd
    return 'run-as ' + pkg + ' sh -c ' + quote(cmd)
  }
  const fileShell = async (file: string, cmd: string) => shell(await fileCommand(file, cmd))
  const mutateFile = async (file: string, cmd: string) => mutationShell(await fileCommand(file, cmd))
  function streamFile(cmd: string, output: 'shell' | 'binary' = 'shell') {
    // On Windows shell -T can still translate LF to CRLF on host stdout.
    // exec-out preserves bytes but merges stderr and lacks a remote exit status.
    const command = output === 'binary' ? ['exec-out', 'exec 2>/dev/null; ' + cmd] : shellArgs(cmd)
    const proc = spawn(path, [...args(), ...command], { windowsHide: true })
    let detail = ''
    proc.stderr.on('data', (data) => {
      if (detail.length < 500) detail += data
    })
    const finished = new Promise<void>((resolve, reject) => {
      proc.once('error', reject)
      proc.once('close', (code) =>
        code === 0 ? resolve() : reject(Error(detail.trim() || '文件读取或写入失败'))
      )
    })
    return { proc, finished }
  }
  async function transfer(remote: string, local: string, push: boolean, signal?: AbortSignal) {
    // Windows shell stdin can fold CRLF and stop at Ctrl-Z. Encode only
    // run-as uploads, which cannot use the regular ADB sync protocol.
    const encode = push && process.platform === 'win32'
    const cmd = await fileCommand(
      remote,
      (encode ? 'base64 -d > ' : push ? 'cat > ' : 'cat ') + quote(remote)
    )
    if (!cmd.startsWith('run-as ')) {
      await run(
        path,
        [...args(), ...(push ? ['push', local, remote] : ['pull', remote, local])],
        1800000,
        undefined,
        signal
      )
      return
    }
    const { proc, finished } = streamFile(push ? cmd : markedShell(cmd))
    const io = push
      ? pipeline(createReadStream(local, { encoding: encode ? 'base64' : undefined }), proc.stdin)
      : pipeline(
          proc.stdout,
          (source) => shellBytes(source, finished),
          createWriteStream(local, { flags: 'wx' }),
          { signal }
        )
    if (push) proc.stdout.resume()
    else proc.stdin.end()
    try {
      await Promise.all([finished, io])
    } finally {
      if (proc.exitCode === null) proc.kill()
    }
  }
  const pull = (remote: string, local: string, signal?: AbortSignal) => transfer(remote, local, false, signal)
  async function upload(
    file: string,
    dest: string,
    source: BigIntStats,
    confirm: () => Promise<boolean>,
    stage?: (temp: string) => void
  ) {
    async function checkSource() {
      const now = await lstat(file, { bigint: true })
      if (
        !now.isFile() ||
        now.dev !== source.dev ||
        now.ino !== source.ino ||
        now.size !== source.size ||
        now.mtimeNs !== source.mtimeNs ||
        now.ctimeNs !== source.ctimeNs
      )
        throw Error('本地文件已变化，请重新上传')
    }
    const target = quote(dest)
    // Compare the device file before confirmation and again in the same shell as mv.
    const version = "stat -c '%d:%i:%s:%y:%z' " + target
    const existing = await fileShell(
      dest,
      `if [ -d ${target} ]; then echo 同名目录已存在; exit 1; fi; ` +
        `if [ -e ${target} ] || [ -L ${target} ]; then ${version}; fi`
    )
    const overwrite = existing !== ''
    if (overwrite && !(await confirm())) return ''
    await verifyTarget()
    await checkSource()

    // A failed push may remove its target. Only rename a complete sibling into place.
    const temp = posix.join(posix.dirname(dest), '.hitools-' + randomUUID() + '.tmp')
    const staged = quote(temp)
    try {
      stage?.(temp)
      await transfer(temp, file, true)
      await checkSource()
      // mv -n may return success when another file appeared during transfer.
      const mode = overwrite ? '-f' : '-n'
      const guard = overwrite
        ? `current=$(${version}) && [ "$current" = ${quote(existing)} ] || { echo 目标文件已变化，请重新确认覆盖; exit 1; }; `
        : ''
      await mutateFile(
        dest,
        `[ -f ${staged} ] && [ ! -L ${staged} ] && [ "$(stat -c %s ${staged})" = "${source.size}" ] || ` +
          '{ echo 上传大小与源文件不符，请重新上传; exit 1; }; ' +
          guard +
          `mv -T ${mode} ${staged} ${target} && ` +
          `{ [ ! -e ${staged} ] || { echo 目标文件已存在，请刷新后重试; exit 1; }; }`
      )
      return '上传完成'
    } catch (error) {
      await mutateFile(dest, 'rm -f ' + staged).catch(() => {})
      throw error
    }
  }

  async function currentUser() {
    const user = await shell('am get-current-user')
    if (!/^\d+$/.test(user)) throw Error('无法确定当前 Android 用户')
    return user
  }

  async function checkUser(expected: string) {
    await verifyTarget()
    if (!expected || expected !== (await currentUser())) throw Error('Android 用户已切换，请刷新列表后重试')
  }

  async function basicApps(filter: string, user: string): Promise<Package[]> {
    const system = filter !== 'user'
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
      .filter(
        (line) =>
          line.startsWith('package:') &&
          packageId.test(line.slice(8)) &&
          (filter === 'all' || filter === 'user' || line.slice(8) === filter)
      )
      .map((line) => ({ id: line.slice(8), system: sys.has(line), enabled: !off.has(line) }))
  }

  async function textStyle(dex: string, route: string): Promise<NativeTextStyle | null> {
    // Only numeric child indices cross the shell boundary. Never interpolate widget content.
    if (!/^0(?:[.][0-9]{1,6}){0,128}$/.test(route)) throw Error('无效的组件路径')
    const program = '/data/local/tmp/hitools-' + randomUUID() + '.dex'
    try {
      await text(['push', dex, program], 4000)
      const raw = await shell(
        `umask 077; trap 'rm -f ${program}' EXIT; chmod 444 ${program} && ` +
          `CLASSPATH=${program}:/system/framework/uiautomator.jar app_process / dev.hitools.device.Layout style ${route} ` +
          '"$(settings --user current get system font_scale 2>/dev/null)"',
        4000
      )
      const data = JSON.parse(raw)
      if (!data || !['type', 'pkg', 'id', 'text', 'bounds'].every((key) => typeof data[key] === 'string'))
        return null
      const size = (value: unknown) =>
        typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
      const color = (value: unknown) =>
        typeof value === 'string' && /^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(value)
          ? value.toUpperCase()
          : undefined
      const { type, pkg, id, text: content, bounds } = data
      return {
        type,
        pkg,
        id,
        text: content,
        bounds,
        px: size(data.px),
        sp: size(data.sp),
        textColor: color(data.textColor),
        backgroundColor: color(data.backgroundColor)
      }
    } catch {
      await shell(`rm -f ${program}`, 3000).catch(() => {})
      return null
    }
  }

  async function layout(dex: string) {
    const base = '/data/local/tmp/hitools-' + randomUUID()
    const program = base + '.dex'
    const tree = base + '.xml'
    const complete = (xml: string) => xml.includes('<hierarchy') && xml.endsWith('</hierarchy>')
    try {
      await text(['push', dex, program])
      const xml = await shell(
        `umask 077; trap 'rm -f ${program} ${tree}' EXIT; chmod 444 ${program} && ` +
          `CLASSPATH=${program}:/system/framework/uiautomator.jar app_process / dev.hitools.device.Layout ${tree} ` +
          `&& [ -s ${tree} ] && cat ${tree}`,
        8000
      )
      if (complete(xml)) return xml
    } catch {
      // A failed push or interrupted shell may not have installed its EXIT trap.
      await shell(`rm -f ${program} ${tree}`, 3000).catch(() => {})
    }

    // Some ROMs restrict app_process. The stock CLI can exit successfully without writing a file.
    const fallback = base + '-stock.xml'
    const output = await shell(
      `umask 077; trap 'rm -f ${fallback}' EXIT; result=$(uiautomator dump ${fallback} 2>&1); ` +
        `if [ -s ${fallback} ]; then cat ${fallback}; else printf '%s' "$result"; fi`,
      20000
    )
    if (complete(output)) return output
    if (/could not get idle state/i.test(output)) throw Error('界面持续变化，请稍后刷新组件树。')
    throw Error('未获取到组件树，请解锁设备并确认当前页面后重试。')
  }

  const displaySize = (density = false) =>
    shell(
      "dumpsys window displays | grep -E 'Display: mDisplayId=|cur=[0-9]+x|^[[:space:]]*mRotation='" +
        (density ? '; wm density 2>/dev/null || true' : ''),
      2000
    )
      .then((dump) => {
        const geometry = displayGeometry(dump)
        const dpi = Number(
          dump.match(/^Override density:\s*(\d+)\s*$/m)?.[1] ??
            dump.match(/^Physical density:\s*(\d+)\s*$/m)?.[1]
        )
        return density && dpi > 0 ? { ...geometry, dpi } : geometry
      })
      .catch(() => undefined)

  async function capture(checkDisplay = false) {
    const [png, display] = await Promise.all([
      bin(['exec-out', 'screencap', '-p']),
      checkDisplay ? displaySize(true) : undefined
    ])
    if (!isPng(png)) throw Error('无法截取设备屏幕')
    return { image: 'data:image/png;base64,' + png.toString('base64'), display }
  }

  async function preview(file: string) {
    const cmd = await fileCommand(file, 'head -c 4194305 ' + quote(file))
    const data = await buffer(shellBytes([await bin(['shell', '-T', markedShell(cmd)])]))
    const type = isPng(data)
      ? 'png'
      : data[0] === 255 && data[1] === 216
        ? 'jpeg'
        : data.toString('ascii', 0, 3) === 'GIF'
          ? 'gif'
          : data.toString('ascii', 8, 12) === 'WEBP'
            ? 'webp'
            : null
    if (type && data.length > 4194304) throw Error('图片过大，请下载后查看')
    if (type) return { image: 'data:image/' + type + ';base64,' + data.toString('base64') }
    if (data.includes(0)) throw Error('二进制文件，请下载后查看')
    return { text: data.toString('utf8', 0, 400004) }
  }

  function stream(kind: StreamKind, since?: string) {
    // adb logcat itself uses the shell text output path, even with -B.
    const cmd =
      kind === 'shell'
        ? ['shell', '-e', 'none', '-tt']
        : [
            'exec-out',
            'exec 2>/dev/null; export ANDROID_LOG_TAGS=' +
              quote(process.env.ANDROID_LOG_TAGS ?? '') +
              '; exec logcat',
            '-B',
            '-T',
            since ?? '300'
          ]
    return spawn(path, [...args(), ...cmd], { windowsHide: true })
  }
  async function apks(pkg: string, user: string) {
    if (!packageId.test(pkg) || !/^\d+$/.test(user)) throw Error('无效的应用或用户')
    return apkPaths(await shell('pm path --user ' + user + ' ' + pkg))
  }
  return {
    isCurrent: current,
    clearedUsage: (identity.clearedUsage ??= new Set<string>()),
    bin,
    text,
    shell,
    fileShell,
    mutateFile,
    mutationShell,
    fileCommand,
    streamFile,
    deviceGuard,
    pull,
    upload,
    currentUser,
    checkUser,
    hardwareSerial,
    verifyTarget,
    verifyCastTarget,
    supportsStdin: () => !legacyCast,
    rootUid,
    packageShell,
    basicApps,
    sample: () => readPerformance(shell),
    displaySize,
    layout,
    textStyle,
    capture,
    preview,
    stream,
    apks
  }
}
export function isPng(data: Buffer) {
  return data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
}
