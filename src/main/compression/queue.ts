/// <reference types="electron-vite/node" />
import createWorker from './worker?nodeWorker'
import type { Worker } from 'node:worker_threads'
import type { Done, Job } from './worker'
import {
  defaults,
  type CompressionRow,
  type CompressionSettings,
  type Format
} from '../../shared/compression'
import { join } from 'node:path'
import { rm, stat, readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'

export interface Entry {
  path: string
  row: CompressionRow
  result?: string
  modified?: number
  temporary: boolean
}

function changed(format: Format, prev: CompressionSettings, next: CompressionSettings) {
  switch (format) {
    case 'jpeg':
      return prev.jpegQuality !== next.jpegQuality
    case 'webp':
      return prev.webpLossless !== next.webpLossless || prev.webpQuality !== next.webpQuality
    case 'png':
      return prev.palette !== next.palette || prev.pngQuality !== next.pngQuality
  }
}
const remove = (path: string) => void rm(path, { force: true }).catch(() => {})

export class CompressionQueue {
  entries = new Map<number, Entry>()
  private seq = 0
  private settings = defaults
  private worker?: Worker
  private running?: { entry: Entry; revision: number; job: Job }
  private folder: string
  private notify: (rows: CompressionRow[]) => void
  constructor(folder: string, notify: (rows: CompressionRow[]) => void) {
    this.folder = folder
    this.notify = notify
  }
  add(path: string, name: string, temporary = false, error?: string) {
    const id = ++this.seq
    this.entries.set(id, {
      path,
      temporary,
      row: { id, name, revision: 0, status: error ? 'failed' : 'waiting', message: error }
    })
  }
  private reset(entry: Entry, status: 'waiting' | 'cancelled') {
    if (entry.result) remove(entry.result)
    entry.result = undefined
    entry.row = {
      ...entry.row,
      status,
      revision: entry.row.revision + 1,
      output: undefined,
      message: undefined,
      mode: undefined
    }
  }
  change(next: CompressionSettings) {
    for (const entry of this.entries.values()) {
      const { format, status } = entry.row
      if (
        format &&
        (status === 'ready' || status === 'skipped' || status === 'running') &&
        changed(format, this.settings, next)
      )
        this.reset(entry, 'waiting')
    }
    this.settings = next
    this.process()
  }
  action(kind: 'retry' | 'cancel' | 'clear', id?: number) {
    for (const entry of this.entries.values()) {
      const row = entry.row
      if (kind === 'clear') {
        if (entry.temporary) remove(entry.path)
        if (entry.result) remove(entry.result)
        this.entries.delete(row.id)
      } else if (kind === 'cancel' && (row.status === 'waiting' || row.status === 'running'))
        this.reset(entry, 'cancelled')
      else if (
        kind === 'retry' &&
        (!id || row.id === id) &&
        entry.path &&
        (row.status === 'failed' || row.status === 'cancelled')
      )
        this.reset(entry, 'waiting')
    }
    this.process()
  }
  async preview(id: number, revision: number) {
    const entry = this.entries.get(id)
    if (!entry || entry.row.revision !== revision || !entry.row.format) throw Error('图片已失效')
    const info = await stat(entry.path)
    if (info.size !== entry.row.size || info.mtimeMs !== entry.modified) throw Error('原图已变更')
    const original = await readFile(entry.path)
    const result = entry.result ? await readFile(entry.result) : undefined
    return { original, result }
  }
  process() {
    const items = Array.from(this.entries.values())
    const entry = !this.running && items.find((item) => item.row.status === 'waiting')
    if (entry) {
      const job: Job = {
        path: entry.path,
        name: entry.row.name,
        settings: this.settings,
        target: join(this.folder, randomUUID())
      }
      entry.row.status = 'running'
      this.running = { entry, revision: entry.row.revision, job }
      try {
        if (!this.worker) {
          const worker = createWorker({})
          this.worker = worker
          worker.on('message', (done: Done) => {
            if (this.worker === worker) this.finish(done)
          })
          const failed = () => {
            if (this.worker !== worker) return
            this.worker = undefined
            this.finish({ error: '压缩线程异常，请检查安装包并重试' })
          }
          worker.on('error', failed)
          worker.on('exit', failed)
        }
        this.worker.postMessage(job)
      } catch {
        queueMicrotask(() => this.finish({ error: '无法启动压缩线程' }))
      }
    }
    this.notify(items.map((item) => item.row))
  }
  private finish(done: Done) {
    const active = this.running
    if (!active) return
    this.running = undefined
    const { entry, revision, job } = active
    const row = entry.row
    if (this.entries.has(row.id) && row.revision === revision) {
      if ('error' in done) {
        row.status = 'failed'
        row.message = done.error
      } else if (changed(done.info.format, job.settings, this.settings)) {
        this.reset(entry, 'waiting')
      } else {
        entry.modified = done.modified
        if (done.output) entry.result = job.target
        entry.row = {
          ...row,
          ...done.info,
          size: done.size,
          output: done.output,
          status: done.output ? 'ready' : 'skipped'
        }
      }
    }
    if (entry.result !== job.target) remove(job.target)
    this.process()
  }
  dispose() {
    this.action('clear')
    const worker = this.worker
    this.worker = undefined
    this.running = undefined
    void worker?.terminate()
  }
}
