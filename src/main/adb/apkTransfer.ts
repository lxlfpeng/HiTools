import { createWriteStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { PassThrough } from 'node:stream'
import { ZipFile } from 'yazl'
import type { client } from './client.ts'
import { fileVersionFormat, quote } from './protocol.ts'

type Reader = Pick<ReturnType<typeof client>, 'apks' | 'shell' | 'checkUser' | 'pull'>
interface CaptureOptions {
  signal?: AbortSignal
  maxBytes?: number
  expected?: string[]
  onFile?: (file: string, offset: number, total: number) => void
  progress?: (index: number, count: number, name: string) => void
}

export async function checkPaths(adb: Reader, pkg: string, user: string, paths: string[]) {
  await adb.checkUser(user)
  const live = await adb.apks(pkg, user)
  if (live.length !== paths.length || live.some((p, i) => p !== paths[i]))
    throw Error('应用已更新，请刷新列表后重试')
}

// Read a bounded batch per round trip. pm path alone cannot detect in-place replacements.
export async function apkVersions(adb: Reader, paths: string[], signal?: AbortSignal) {
  const result: string[] = []
  for (let i = 0; i < paths.length; i += 32) {
    signal?.throwIfAborted()
    const group = paths.slice(i, i + 32)
    const lines = (
      await adb.shell("stat -Lc '" + fileVersionFormat + "' " + group.map(quote).join(' '))
    ).split(/\r?\n/)
    if (
      lines.length !== group.length ||
      lines.some((line) => !/^8[\da-f]{3}\|[1-9]\d*\|-?\d+\|\d+:\d+:[^|]+$/i.test(line))
    )
      throw Error('无法确认所有 APK 的文件信息')
    result.push(...lines)
  }
  return result
}

// The caller owns a new private staging directory. Never derive a local path from device text.
export async function captureApks(
  adb: Reader,
  pkg: string,
  user: string,
  paths: string[],
  dir: string,
  { signal, maxBytes, progress, expected, onFile }: CaptureOptions = {}
) {
  signal?.throwIfAborted()
  await checkPaths(adb, pkg, user, paths)
  const initial = await apkVersions(adb, paths, signal)
  if (expected && initial.some((v, i) => v !== expected[i])) throw Error('应用文件已变化，请重新导出 APK')
  const sizes = initial.map((v) => Number(v.split('|')[1]))
  const total = sizes.reduce((sum, n) => sum + n, 0)
  if (!Number.isSafeInteger(total)) throw Error('无法确定安装包大小')
  const checkLimit = (size: number) => {
    if (maxBytes !== undefined && size > maxBytes)
      throw Error('安装包超过 512 MiB 分析上限，仍可从应用列表导出。')
  }
  checkLimit(total)
  const local = paths.map((_, i) => join(dir, i + '.apk'))
  let offset = 0
  for (const [i, path] of paths.entries()) {
    signal?.throwIfAborted()
    progress?.(i + 1, paths.length, posix.basename(path))
    onFile?.(local[i], offset, total)
    await adb.pull(path, local[i], signal)
    offset += sizes[i]
    const stat = await lstat(local[i])
    if (!stat.isFile() || stat.size !== sizes[i]) throw Error('下载大小与设备不符，请重新获取安装包')
  }
  signal?.throwIfAborted()
  await checkPaths(adb, pkg, user, paths)
  const final = await apkVersions(adb, paths, signal)
  if (final.some((v, i) => v !== initial[i])) throw Error('应用文件已变化，请重新获取安装包')
  await adb.checkUser(user)
  signal?.throwIfAborted()
  if (paths.length === 1) return { path: local[0], size: total }
  const path = join(dir, 'bundle.apks')
  const zip = new ZipFile()
  const stream = zip.outputStream as PassThrough
  zip.on('error', (error) => stream.destroy(error))
  progress?.(paths.length, paths.length, '')
  for (const [i, input] of local.entries()) {
    zip.addFile(input, posix.basename(paths[i]), { compress: false, mode: 0o100644 })
  }
  zip.end()
  await pipeline(stream, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal })
  const { size } = await lstat(path)
  checkLimit(size)
  return { path, size }
}
