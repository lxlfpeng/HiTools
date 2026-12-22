import { parentPort } from 'node:worker_threads'
import { open, writeFile } from 'node:fs/promises'
import { encode } from './encode'
import type { CompressionSettings, ImageInfo } from '../../shared/compression'
import { photoSizeLimit, photoTooLarge } from '../../shared/photo'

export interface Job {
  path: string
  name: string
  target: string
  settings: CompressionSettings
}
export type Done = { info: ImageInfo; size: number; output?: number; modified: number } | { error: string }

async function run(job: Job): Promise<Done> {
  const file = await open(job.path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile()) throw Error('请选择普通文件')
    if (stat.size > photoSizeLimit) throw Error(photoTooLarge)
    const input = await file.readFile()
    const { data, ...info } = await encode(input, job.name, job.settings)
    if (data) await writeFile(job.target, data, { flag: 'wx', mode: 0o600 })
    return { info, size: input.length, output: data?.length, modified: stat.mtimeMs }
  } finally {
    await file.close()
  }
}

parentPort!.on('message', async (job: Job) => {
  try {
    parentPort!.postMessage(await run(job))
  } catch (error) {
    const message = (error as Error).message
    const reason = /pixel limit/i.test(message)
      ? '超过 6400 万像素'
      : /^[\u4e00-\u9fff]|^PNG /.test(message)
        ? message
        : (error as NodeJS.ErrnoException).code === 'ENOSPC'
          ? '临时磁盘空间不足'
          : '无法处理，请检查文件是否完整且可读'
    parentPort!.postMessage({ error: reason })
  }
})
