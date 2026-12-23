import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { PerfMeta, PerfOptions, Point } from '../../shared/performance'
export function performanceHistory(dir: string) {
  const active = new Set<string>()
  function file(id: string, ext = 'json') {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('无效的性能记录')
    return join(dir, id + '.' + ext)
  }
  function start(name: string, serial: string, options: PerfOptions) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const id = randomUUID()
    const meta: PerfMeta = { id, name, serial, options, start: Date.now(), count: 0 }
    function save() {
      writeFileSync(file(id, 'tmp'), JSON.stringify(meta), { mode: 0o600 })
      renameSync(file(id, 'tmp'), file(id))
    }
    writeFileSync(file(id, 'jsonl'), '', { flag: 'wx', mode: 0o600 })
    save()
    active.add(id)
    return {
      meta,
      append(point: Point) {
        appendFileSync(file(id, 'jsonl'), JSON.stringify(point) + '\n')
        meta.count++
      },
      stop(reason?: string) {
        meta.end = Date.now()
        meta.reason = reason
        active.delete(id)
        save()
      }
    }
  }
  async function metadata(id: string): Promise<PerfMeta> {
    const data = JSON.parse(await readFile(file(id), 'utf8'))
    if (data?.id !== id || active.has(id) || !data.options) throw Error('性能记录不可用')
    return data
  }
  async function read(id: string) {
    const meta = await metadata(id)
    const text = await readFile(file(id, 'jsonl'), 'utf8')
    const points: Point[] = text
      .split('\n')
      .slice(0, -1)
      .map((s) => JSON.parse(s))
    return { meta: { ...meta, count: points.length, end: meta.end ?? points.at(-1)?.time }, points }
  }
  return {
    start,
    read,
    async list() {
      const names = await readdir(dir).catch((e) => {
        if (e.code === 'ENOENT') return []
        throw e
      })
      const items: PerfMeta[] = []
      for (const name of names) {
        if (!name.endsWith('.json')) continue
        const id = name.slice(0, -5)
        if (active.has(id)) continue
        try {
          const meta = await metadata(id)
          items.push(meta.end ? meta : { ...(await read(id)).meta, reason: '录制中断' })
        } catch {
          continue
        }
      }
      return items.sort((a, b) => b.start - a.start)
    },
    async remove(id: string) {
      await metadata(id)
      await rm(file(id, 'jsonl'), { force: true })
      await rm(file(id))
    }
  }
}
