import { constants, createWriteStream, lstatSync, readdirSync, rmSync, type BigIntStats } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const changed = 'APK 文件已变化，请重新拖入并确认'

// This directory is private to the single-instance profile. At startup any
// remaining batches belong to an interrupted run. Never follow a directory link.
export function cleanStagedApks(root: string) {
  try {
    if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^hitools-apk-[A-Za-z0-9]{6}$/.test(entry.name)) continue
      try {
        rmSync(join(root, entry.name), { recursive: true, force: true })
      } catch {
        // ADB may still hold a file open. Retry on the next launch.
      }
    }
  } catch {
    // A cleanup failure must not block startup or shutdown.
  }
}

function version(info: BigIntStats) {
  if (!info.isFile()) throw Error('请拖入普通 APK 文件')
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
}

// Remember the whole selection before showing the native confirmation dialog.
export async function prepareApks(files: string[]) {
  const versions = await Promise.all(files.map(async (file) => version(await stat(file, { bigint: true }))))
  function verify(info: BigIntStats, index: number) {
    if (version(info) !== versions[index]) throw Error(changed)
  }
  async function verifySelection() {
    for (const [i, file] of files.entries()) {
      const info = await stat(file, { bigint: true }).catch(() => undefined)
      if (!info) throw Error(changed)
      verify(info, i)
    }
  }
  return async function withCopies<T>(temp: string, install: (copies: string[]) => Promise<T>) {
    await verifySelection()
    await mkdir(temp, { recursive: true, mode: 0o700 })
    if (!(await lstat(temp)).isDirectory()) throw Error('APK 暂存目录不可用')
    const dir = await mkdtemp(join(temp, 'hitools-apk-'))
    const copies: string[] = []
    try {
      // adb reopens paths by name. Give it private copies made from checked
      // descriptors so even a replacement after validation cannot be installed.
      for (const [i, file] of files.entries()) {
        const folder = join(dir, String(i))
        await mkdir(folder)
        const copy = join(folder, basename(file))
        const source = await open(file, constants.O_RDONLY | constants.O_NONBLOCK).catch(() => {
          throw Error(changed)
        })
        try {
          verify(await source.stat({ bigint: true }), i)
          await pipeline(
            source.createReadStream({ autoClose: false }),
            createWriteStream(copy, { flags: 'wx', mode: 0o600 })
          )
          verify(await source.stat({ bigint: true }), i)
          copies.push(copy)
        } finally {
          await source.close()
        }
      }
      await verifySelection()
      return await install(copies)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
