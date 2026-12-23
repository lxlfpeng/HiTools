import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { crc32 } from 'node:zlib'
import { openPromise, type Entry } from 'yauzl'
import type { client } from './client'
import type { AdbResults, InstallOptions } from '../../shared/adb'

const defaults: InstallOptions = { replace: true, test: false, downgrade: false, split: false }
export function installOptions(input: string) {
  if (!input) return defaults
  const options = JSON.parse(input)
  if (!options || Object.keys(defaults).some((key) => typeof options[key] !== 'boolean'))
    throw Error('无效的安装选项')
  return options as InstallOptions
}

// An APKS exported from a phone is one install session. Never mix standalone
// variants with a split set, or use archive-supplied names as local paths.
async function withApks(file: string, install: (paths: string[]) => Promise<void>) {
  const zip = await openPromise(file, { strictFileNames: true, autoClose: false })
  let dir: string | undefined
  try {
    if (zip.entryCount > 4096) throw Error('APKS 条目过多')
    const entries: Entry[] = []
    const names = new Set<string>()
    let size = 0
    for await (const entry of zip.eachEntry()) {
      if (!/\.apk$/i.test(entry.fileName)) continue
      const name = entry.fileName.toLowerCase()
      size += entry.uncompressedSize
      if (names.has(name) || entry.isEncrypted() || !entry.uncompressedSize)
        throw Error('APKS 包含重复、加密或空的 APK')
      if (entries.length >= 256 || size > 4 * 1024 ** 3) throw Error('APKS 超过 256 个分包或 4 GiB')
      names.add(name)
      entries.push(entry)
    }
    if (!entries.length) throw Error('APKS 内没有 APK 文件')
    if (
      entries.length > 1 &&
      entries.some((e) => /(^|\/)(standalones?\/|universal\.apk$|standalone[-.])/i.test(e.fileName))
    )
      throw Error('APKS 包含多个设备变体，请选择适合此设备的一组分包')
    dir = await mkdtemp(join(tmpdir(), 'hitools-install-'))
    const paths: string[] = []
    for (const entry of entries) {
      const path = join(dir, paths.length + '.apk')
      const input = await zip.openReadStreamPromise(entry)
      let crc = 0
      input.on('data', (chunk: Buffer) => {
        crc = crc32(chunk, crc)
      })
      await pipeline(input, createWriteStream(path, { flags: 'wx', mode: 0o600 }))
      if (crc !== entry.crc32) throw Error('APKS 文件校验失败')
      paths.push(path)
    }
    await install(paths)
  } finally {
    zip.close()
    if (dir) await rm(dir, { recursive: true, force: true })
  }
}

export async function installApks(
  adb: ReturnType<typeof client>,
  user: string,
  files: string[],
  progress: (name: string, index: number) => void,
  options: InstallOptions = defaults
): Promise<AdbResults['install']> {
  if (!files.length) return ''
  if (!files.every((file) => /\.apks?$/i.test(file))) throw Error('请选择 APK 或 APKS 文件')
  if (
    options.split &&
    (files.length < 2 || files.length > 256 || files.some((file) => !/\.apk$/i.test(file)))
  )
    throw Error('合并安装需要选择同一应用的主 APK 和分包 APK')
  const flags = [options.replace ? '-r' : '-R']
  if (options.test) flags.push('-t')
  if (options.downgrade) flags.push('-d')
  const install = async (paths: string[]) => {
    const result = await adb.text(
      [paths.length > 1 ? 'install-multiple' : 'install', ...flags, '--user', user, ...paths],
      180000
    )
    if (!/^Success\b/m.test(result)) throw Error(result || '安装失败')
  }
  const completed: string[] = []
  const failures: string[] = []
  const jobs = options.split ? [files] : files.map((file) => [file])
  for (const [i, paths] of jobs.entries()) {
    const file = paths[0]
    const label = basename(file) + (paths.length > 1 ? ' 等 ' + paths.length + ' 个分包' : '')
    try {
      await adb.checkUser(user)
      progress(label, i + 1)
    } catch (e) {
      failures.push(
        '已中止剩余 ' + (jobs.length - i) + ' 项安装。' + (e instanceof Error ? e.message : String(e))
      )
      break
    }
    try {
      if (/\.apks$/i.test(file)) {
        await withApks(file, async (extracted) => {
          await adb.checkUser(user)
          await install(extracted)
        })
      } else await install(paths)
      completed.push(label)
    } catch (e) {
      failures.push(label + ' ' + String(e))
    }
  }
  const summary = '已安装 ' + completed.length + ' / ' + jobs.length + ' 个应用'
  if (failures.length) return { summary, completed, failures }
  return jobs.length === 1 ? '安装成功' : summary
}
