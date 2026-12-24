import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { StorageGroup, StorageReport } from '../shared/storage'

const runtime = ['Cache', 'Code Cache']
function category(name: string): StorageGroup {
  if (runtime.includes(name)) return 'runtime'
  if (name === 'IndexedDB') return 'database'
  if (['GPUCache', 'GraphiteDawnCache', 'DawnWebGPUCache', 'DawnGraphiteCache'].includes(name))
    return 'graphics'
  if (['cast-apk-staging', 'compression-cache'].includes(name) || name.startsWith('.hitools-apk-'))
    return 'temporary'
  if (name === 'performance') return 'performance'
  if (/^hash-history\.sqlite(?:-wal|-shm|-journal)?$/.test(name)) return 'hash'
  if (name === 'session.json') return 'session'
  return 'other'
}

// Classification is for display only. No path from this inventory is ever a deletion target.
export async function inspectStorage(profile: string, runtimeOnly = false): Promise<StorageReport> {
  const report: StorageReport = {
    bytes: {
      runtime: 0,
      database: 0,
      graphics: 0,
      temporary: 0,
      performance: 0,
      hash: 0,
      session: 0,
      other: 0
    },
    partial: false,
    unsafeRuntime: false
  }
  const root = await lstat(profile)
  if (!root.isDirectory()) throw Error('无法确认用户数据目录')
  const pending = (runtimeOnly ? runtime : await readdir(profile)).map((name) => ({
    path: join(profile, name),
    group: category(name)
  }))
  // Limit outstanding filesystem requests even for a large Chromium cache.
  while (pending.length) {
    await Promise.all(
      pending.splice(-16).map(async ({ path, group }) => {
        try {
          const info = await lstat(path)
          if (info.isSymbolicLink() || info.dev !== root.dev) {
            if (group === 'runtime') report.unsafeRuntime = true
            return
          }
          if (info.isDirectory()) {
            for (const name of await readdir(path)) pending.push({ path: join(path, name), group })
          } else if (info.isFile()) {
            report.bytes[group] += info.size
            if (group === 'runtime' && info.nlink !== 1) report.unsafeRuntime = true
          }
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
          report.partial = true
          if (group === 'runtime') report.unsafeRuntime = true
        }
      })
    )
  }
  return report
}
