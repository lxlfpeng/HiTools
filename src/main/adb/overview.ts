import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { client } from './client.ts'

export async function openAdbCli(path: string) {
  const exe = isAbsolute(path)
    ? path
    : (process.env.PATH || '')
        .split(delimiter)
        .filter(Boolean)
        .map((dir) => resolve(dir, path))
        .find(existsSync)
  if (!exe || !existsSync(exe)) throw Error('找不到 ADB，请先在 ADB 设置中选择程序')
  const cwd = dirname(exe)
  // Use the configured directory as an argument, never interpolate it into a shell command.
  const mac = process.platform === 'darwin'
  const windows = process.platform === 'win32'
  const program = mac ? '/usr/bin/open' : windows ? 'cmd.exe' : 'x-terminal-emulator'
  const args = mac ? ['-a', 'Terminal', cwd] : windows ? ['/d', '/c', 'start', 'cmd.exe', '/d'] : ['-w', cwd]
  await new Promise<void>((done, fail) => {
    const child = spawn(program, args, { cwd, detached: true, stdio: 'ignore' })
    child.once('error', fail)
    if (mac) child.once('exit', (code) => (code === 0 ? done() : fail(Error('无法打开系统终端'))))
    else
      child.once('spawn', () => {
        child.unref()
        done()
      })
  })
  return '已打开 ADB 所在目录的终端'
}

export async function rootMode(
  adb: ReturnType<typeof client>,
  confirm: (message: string) => Promise<boolean>
) {
  if ((await adb.shell('id -u')) === '0') return 'ADB 已处于 Root 模式'
  if (!(await confirm('尝试以 Root 权限重启所选设备的 ADB 服务？此设备的调试连接将暂时中断。'))) return ''
  await adb.verifyTarget()
  const reply = await adb.text(['root'])
  // Production builds may reject adb root even when the CLI exits successfully.
  if (/cannot run as root|not allowed|not supported|denied/i.test(reply))
    throw Error('此设备不支持 ADB Root 模式')
  if (!/restarting adbd as root|already running as root/i.test(reply))
    throw Error(reply || '设备未确认 Root 请求')
  for (const wait of [400, 600, 1000, 1500, 2000]) {
    await delay(wait)
    const uid = await adb.rootUid().catch(() => '')
    if (uid === '0') return '已确认 ADB 处于 Root 模式'
  }
  throw Error('未能确认 Root 状态，请在设备重新连接后刷新概览')
}
