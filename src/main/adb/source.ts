import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, isAbsolute, join } from 'node:path'
import type { AdbProgram, AdbSource } from '../../shared/adb'
import { run } from './client.ts'

export const adbName = process.platform === 'win32' ? 'adb.exe' : 'adb'

export function localCandidates(env = process.env) {
  const home = homedir()
  const sdk = [
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    join(home, 'Library/Android/sdk'),
    join(home, 'Android/Sdk'),
    join(home, 'AppData/Local/Android/Sdk')
  ]
  const dirs = [
    ...sdk.filter(Boolean).map((root) => join(root!, 'platform-tools')),
    ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin']),
    ...(env.PATH || '').split(delimiter).map((dir) => dir.replace(/^"|"$/g, ''))
  ]
  return [...new Set(dirs.filter(isAbsolute).map((dir) => join(dir, adbName)))]
}

export function validAdbPath(path: string) {
  return isAbsolute(path) && /^adb(\.exe)?$/i.test(basename(path))
}

export function sourceOptions(mode: string, custom: string): AdbSource {
  if (mode !== 'auto' && mode !== 'custom' && mode !== 'bundled') throw Error('无效的 ADB 来源')
  if (typeof custom !== 'string' || (custom && !validAdbPath(custom))) throw Error('请选择 adb 或 adb.exe')
  return { mode, custom }
}

export function readSource(profile: string): AdbSource {
  try {
    const { mode, custom } = JSON.parse(readFileSync(join(profile, 'adb-source.json'), 'utf8'))
    return sourceOptions(mode, custom)
  } catch {}
  try {
    const legacy = readFileSync(join(profile, 'adb-path.txt'), 'utf8').trim()
    if (validAdbPath(legacy)) return { mode: 'custom', custom: legacy }
  } catch {}
  return { mode: 'auto', custom: '' }
}

export function saveSource(profile: string, options: AdbSource) {
  const file = join(profile, 'adb-source.json')
  writeFileSync(file + '.tmp', JSON.stringify(options), { mode: 0o600 })
  renameSync(file + '.tmp', file)
}

export function executableStamp(path: string) {
  try {
    const stat = statSync(path, { bigint: true })
    return [stat.dev, stat.ino, stat.mode, stat.size, stat.ctimeNs, stat.mtimeNs].join(':')
  } catch {
    return ''
  }
}

async function probe(path: string, source: AdbProgram['source']): Promise<AdbProgram> {
  const output = (await run(path, ['version'], 4000)).toString()
  const protocol = output.match(/^Android Debug Bridge version (1\.0\.(\d+))\s*$/m)
  if (!protocol) throw Error('ADB 版本检测失败，请检查所选程序')
  return {
    path,
    source,
    protocol: Number(protocol[2]),
    version: output.match(/^Version (\S+)/m)?.[1] || protocol[1]
  }
}

export async function detectAdb(options: AdbSource, bundled: string, candidates = localCandidates()) {
  if (options.mode === 'custom') {
    if (!validAdbPath(options.custom)) throw Error('请选择 adb 或 adb.exe')
    return probe(options.custom, 'custom')
  }
  if (options.mode === 'auto') {
    for (const path of candidates) {
      if (path === bundled || !existsSync(path)) continue
      try {
        return await probe(path, 'local')
      } catch {
        // A stale SDK or broken symlink must not hide the next usable ADB.
      }
    }
  }
  if (!existsSync(bundled)) throw Error('找不到内置 ADB，请检查安装包或选择本机 ADB')
  return probe(bundled, 'bundled')
}
