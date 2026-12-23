import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { atomicWrite } from './atomic.ts'
import type { AppRelease } from '../shared/appUpdates.ts'

const repo = 'lxlfpeng/HiTools'
export const releasesUrl = 'https://github.com/' + repo + '/releases'
const stable = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
export function autoCheckDue(enabled: boolean, last: number, now = Date.now()) {
  return enabled && (!last || last > now || now - last >= 86400000)
}

class RateLimit extends Error {}

async function request(url: string, signal: AbortSignal, method: 'GET' | 'HEAD' = 'GET') {
  // Never follow URLs supplied by release notes or arbitrary redirects.
  let response = await fetch(url, {
    signal,
    method,
    redirect: 'manual',
    headers: { 'User-Agent': 'HiTools-Updates' }
  })
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel()
    const target = new URL(response.headers.get('location') || '', url)
    if (
      target.origin !== 'https://release-assets.githubusercontent.com' &&
      target.origin !== 'https://objects.githubusercontent.com'
    )
      throw Error('安装包下载地址无效')
    response = await fetch(target.href, { signal, method, redirect: 'error' })
  }
  if (response.status !== 200 || (method === 'GET' && !response.body)) {
    await response.body?.cancel()
    if (response.status === 403 || response.status === 429)
      throw new RateLimit('GitHub 请求受限，请稍后再试。')
    throw Error('访问 GitHub 失败（HTTP ' + response.status + '）')
  }
  return response
}

async function readText(url: string, limit: number, cancel?: AbortSignal) {
  const timeout = AbortSignal.timeout(15000)
  const chunks: Buffer[] = []
  let size = 0
  const reader = (await request(url, cancel ? AbortSignal.any([cancel, timeout]) : timeout)).body!.getReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if ((size += value.byteLength) > limit) throw Error('更新信息超出大小限制')
      chunks.push(Buffer.from(value))
    }
    return Buffer.concat(chunks).toString('utf8')
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function latestUpdate(
  current: string,
  platform: string,
  arch: string
): Promise<AppRelease | null> {
  let data
  let tag: string
  try {
    const raw = await readText('https://api.github.com/repos/' + repo + '/releases/latest', 1024 * 1024)
    data = JSON.parse(raw)
    if (data?.draft !== false || data?.prerelease !== false) throw Error('无法识别正式版本号')
    tag = data.tag_name
  } catch (error) {
    if (!(error instanceof RateLimit)) throw error
    // A shared IP may exhaust the public API limit. The release page points to
    // the stable tag without requiring a token or scraping GitHub HTML.
    const response = await fetch(releasesUrl + '/latest', {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000)
    })
    const location = response.headers.get('location')
    const prefix = releasesUrl + '/tag/'
    if (response.status !== 302 || !location?.startsWith(prefix)) throw error
    tag = location.slice(prefix.length)
  }
  if (typeof tag !== 'string' || !tag.startsWith('v') || !stable.test(tag.slice(1)) || !stable.test(current))
    throw Error('无法识别正式版本号')
  const version = tag.slice(1)
  const local = current.split('.').map(Number)
  const delta = version
    .split('.')
    .map((part, i) => Number(part) - local[i])
    .find((n) => n !== 0)
  if (!delta || delta < 0) return null
  const suffix: Record<string, string> = {
    'darwin-arm64': 'macOS-arm64.dmg',
    'darwin-x64': 'macOS-x64.dmg',
    'win32-x64': 'Windows-x64.exe',
    'linux-x64': 'Linux-x64.AppImage'
  }
  const target = suffix[platform + '-' + arch]
  if (!target) throw Error('暂无适合当前平台的安装包')
  const name = 'HiTools-' + tag + '-' + target
  let size: number, digest: string | undefined, notes: string
  if (data) {
    const asset = (file: string) => {
      const matches = Array.isArray(data.assets)
        ? data.assets.filter((a: { name: string }) => a?.name === file)
        : []
      if (matches.length !== 1) throw Error('发布文件不完整，请稍后再试。')
      return matches[0]
    }
    asset('SHA256SUMS.txt')
    const installer = asset(name)
    size = installer.size
    digest = installer.digest
    notes = typeof data.body === 'string' ? data.body : ''
  } else {
    const url = releasesUrl + '/download/' + tag + '/' + name
    const head = await request(url, AbortSignal.timeout(15000), 'HEAD')
    size = Number(head.headers.get('content-length'))
    notes = await readText(
      'https://raw.githubusercontent.com/' + repo + '/' + tag + '/docs/releases/' + tag + '.md',
      128 * 1024
    ).catch(() => '')
  }
  if (!Number.isSafeInteger(size) || size <= 0 || size > 1024 ** 3) throw Error('安装包大小无效')
  return {
    version,
    name,
    size,
    digest,
    notes: notes.slice(0, 32000)
  }
}

export interface Installer {
  path: string
  size: number
  sha256: string
}
export async function verifyInstaller(file: Installer) {
  const stat = await lstat(file.path)
  if (!stat.isFile() || stat.size !== file.size) throw Error('安装包校验失败，请重新下载。')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file.path, { end: file.size - 1 })) hash.update(chunk)
  if (hash.digest('hex') !== file.sha256) throw Error('安装包校验失败，请重新下载。')
}

export async function downloadUpdate(
  update: AppRelease,
  folder: string,
  cancel: AbortSignal,
  progress: (bytes: number) => void
): Promise<Installer> {
  const base = releasesUrl + '/download/v' + update.version + '/'
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(30 * 60 * 1000)])
  const sums = await readText(base + 'SHA256SUMS.txt', 65536, signal)
  signal.throwIfAborted()
  const matches = sums
    .split(/\r?\n/)
    .map((line) => line.match(/^([a-f0-9]{64}) [ *](.+)$/))
    .filter((m) => m?.[2] === update.name)
  const sha256 = matches[0]?.[1]
  if (matches.length !== 1 || !sha256 || (update.digest != null && update.digest !== 'sha256:' + sha256))
    throw Error('发布文件的 SHA-256 校验信息缺失或不一致。')
  await mkdir(folder, { recursive: true })
  const dir = await mkdtemp(join(folder, 'HiTools-'))
  const path = join(dir, update.name)
  try {
    await atomicWrite(path, async (handle) => {
      const hash = createHash('sha256')
      let size = 0
      const reader = (await request(base + update.name, signal)).body!.getReader()
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          signal.throwIfAborted()
          size += value.byteLength
          if (size > update.size) throw Error('安装包超出预期大小')
          hash.update(value)
          await handle.writeFile(value)
          progress(size)
        }
        signal.throwIfAborted()
        if (size !== update.size || hash.digest('hex') !== sha256)
          throw Error('安装包 SHA-256 校验失败，请重新下载。')
      } finally {
        await reader.cancel().catch(() => {})
      }
    })
    signal.throwIfAborted()
    if (update.name.endsWith('.AppImage')) await chmod(path, 0o700)
    return { path, sha256, size: update.size }
  } catch (error) {
    await unlink(path).catch(() => {})
    await rmdir(dir).catch(() => {})
    throw error
  }
}
