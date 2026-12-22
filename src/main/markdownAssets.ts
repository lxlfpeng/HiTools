import { GFM, parser } from '@lezer/markdown'
import { basename, join } from 'node:path'
import { lstat, mkdir, open, readFile, rmdir, unlink } from 'node:fs/promises'
import type { MarkdownImage } from '../shared/markdown'

const markdown = parser.configure(GFM)
const attachment = /^assets\/[a-f0-9-]{36}\.(png|jpg|webp|gif|avif)$/
const label = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

// Resolve references only after collecting all definitions. Examples in code
// fences and unused definitions must never cause a file to be copied.
export function referencedImages(text: string) {
  const paths = new Set<string>()
  if (!text.includes('assets/')) return paths
  const definitions = new Map<string, string>()
  const references = new Set<string>()
  markdown.parse(text).iterate({
    enter(cursor) {
      if (cursor.name !== 'Image' && cursor.name !== 'LinkReference') return
      const node = cursor.node
      const url = node.getChild('URL')
      const path =
        url &&
        text
          .slice(url.from, url.to)
          .replace(/^<|>$/g, '')
          .replace(/^(?:\.\/)+/, '')
      const ref = node.getChild('LinkLabel')
      const name = ref && label(text.slice(ref.from + 1, ref.to - 1))
      if (cursor.name === 'LinkReference') {
        if (name && path && !definitions.has(name)) definitions.set(name, path)
      } else if (path) {
        if (attachment.test(path)) paths.add(path)
      } else {
        const end = node.getChildren('LinkMark')[1]
        if (end) references.add(name || label(text.slice(node.from + 2, end.from)))
      }
    }
  })
  for (const name of references) {
    const path = definitions.get(name)
    if (path && attachment.test(path)) paths.add(path)
  }
  return paths
}

type Check = (path: string, folder?: boolean) => Promise<string>

export async function saveWithImages(
  root: string,
  images: MarkdownImage[],
  checked: Check,
  commit: () => Promise<void>
) {
  if (!images.length) return commit()
  const dir = join(root, 'assets')
  const created: { path: string; ino: bigint; dev: bigint }[] = []
  const madeDir = await mkdir(dir, { recursive: true })
  try {
    await checked(dir, true)
    for (const image of images) {
      if (
        !attachment.test(image.path) ||
        !(image.data instanceof Uint8Array) ||
        image.data.length > 16 * 1024 * 1024
      )
        throw Error('图片格式或大小无效')
      const path = join(dir, basename(image.path))
      const file = await open(path, 'wx', 0o600).catch(async (error) => {
        if (error.code !== 'EEXIST' || !(await readFile(await checked(path))).equals(image.data)) throw error
      })
      if (!file) continue
      try {
        const { ino, dev } = await file.stat({ bigint: true })
        created.push({ path, ino, dev })
        await file.writeFile(image.data)
      } finally {
        await file.close()
      }
    }
    await commit()
  } catch (error) {
    // Do not remove pre-existing files, or replacements made by another app.
    for (const item of created) {
      try {
        const stat = await lstat(item.path, { bigint: true })
        if (stat.ino === item.ino && stat.dev === item.dev) await unlink(item.path)
      } catch {
        /* Already removed or inaccessible. */
      }
    }
    if (madeDir) await rmdir(dir).catch(() => {})
    throw error
  }
}
