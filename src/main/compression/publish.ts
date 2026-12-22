import { copyFile, link, unlink } from 'node:fs/promises'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, parse } from 'node:path'

// A hard link publishes the finished sibling atomically, even if another process
// created the target after the user selected it. Never replace an existing file.
export async function publish(source: string, target: string): Promise<string> {
  const { dir, name, ext } = parse(target)
  const temp = join(dir, '.hitools-' + randomUUID() + '.tmp')
  await copyFile(source, temp, constants.COPYFILE_EXCL)
  try {
    for (let i = 0; ; i++) {
      const path = i ? join(dir, name + ' (' + i + ')' + ext) : target
      try {
        await link(temp, path).catch(async (error: NodeJS.ErrnoException) => {
          // exFAT and some network shares cannot link, but still support exclusive creation.
          if (!['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM'].includes(error.code ?? '')) throw error
          await copyFile(temp, path, constants.COPYFILE_EXCL)
        })
        return path
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
        throw error
      }
    }
  } finally {
    await unlink(temp).catch(() => {})
  }
}
