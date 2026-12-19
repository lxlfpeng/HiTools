import { open, realpath, rename, stat, unlink, type FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

// Stage in the same directory so the final rename never crosses filesystems.
export async function atomicWrite(path: string, write: (file: FileHandle) => Promise<void>) {
  let dest = path,
    mode = 0o600
  try {
    dest = await realpath(path)
    const info = await stat(dest)
    if (!info.isFile()) throw Error('请选择普通文件')
    mode = info.mode & 0o777
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const temp = join(dirname(dest), '.hitools-' + randomUUID() + '.tmp')
  const handle = await open(temp, 'wx', 0o600)
  try {
    try {
      await write(handle)
      await handle.chmod(mode)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temp, dest)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}
