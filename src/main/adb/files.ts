import { rmSync } from 'node:fs'
import { app, dialog, shell, type BrowserWindow } from 'electron'
import { basename, dirname, extname, join, posix, relative } from 'node:path'
import {
  constants,
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  rmdir
} from 'node:fs/promises'
import { apkVersions, captureApks, checkPaths } from './apkTransfer'
import { randomUUID } from 'node:crypto'
import type { Entry, FileTarget, Package, Transfer } from '../../shared/adb'
import {
  apkFileName,
  child,
  directoryCommand,
  entries,
  fileVersionFormat,
  packageId,
  quote,
  remotePath
} from './protocol'
import type { client } from './client'

type Device = ReturnType<typeof client>
const versionPattern = /^([\da-f]+)\|\d+\|-?\d+\|\d+:\d+:[^|\r\n]+$/i

// Check the listed entry itself (including symlinks) in the same shell as the mutation.
export function fileVersionGuard(path: string, version?: string) {
  if (typeof version !== 'string' || !versionPattern.test(version))
    throw Error('无法确认文件身份，请刷新目录后重试')
  return `current=$(stat -c '${fileVersionFormat}' ${quote(path)}) && [ "$current" = ${quote(version)} ] || { echo 文件已变化，请刷新目录后重试; exit 1; }; `
}

// A link can remain unchanged while its target is replaced. Track both identities.
export async function sourceVersion(adb: Device, remote: string, expected?: string) {
  const target = quote(remote)
  const entry = await adb.fileShell(remote, `stat -c '${fileVersionFormat}' ${target}`)
  const mode = entry.match(versionPattern)
  if (!mode) throw Error('无法确认设备文件身份，请刷新目录后重试')
  let version = entry
  if ((parseInt(mode[1], 16) & 0xf000) === 0xa000) {
    const resolved = await adb.fileShell(remote, `stat -Lc '${fileVersionFormat}' ${target}`)
    if (!versionPattern.test(resolved)) throw Error('无法确认链接目标，请刷新目录后重试')
    version += '\n' + resolved
  }
  if (expected !== undefined && expected !== version) throw Error('设备文件已变化，请刷新目录后重试')
  return version
}

const icons = new Map<string, string>()
async function addIcons(rows: Entry[]) {
  const extensions = new Map<string, Entry[]>()
  for (const file of rows) {
    if (file.dir) continue
    const ext = extname(file.name).toLowerCase()
    if (
      !/^\.[a-z0-9]{1,12}$/.test(ext) ||
      /^\.(txt|log|md|csv|xml|json|html?|css|js|png|gif|bmp|webp|jpe?g|svg|mp[34]|m4[av]|webm|mov|ogg|wav|flac|avi|mkv)$/i.test(
        ext
      )
    )
      continue
    if (!extensions.has(ext)) extensions.set(ext, [])
    extensions.get(ext)!.push(file)
  }
  await Promise.all(
    [...extensions].slice(0, 64).map(async ([ext, files]) => {
      if (!icons.has(ext)) {
        const icon = await app.getFileIcon('file' + ext, { size: 'normal' }).catch(() => null)
        if (!icon || icon.isEmpty()) return
        if (icons.size >= 256) icons.clear()
        icons.set(ext, icon.toDataURL())
      }
      for (const file of files) file.thumbnail = icons.get(ext)
    })
  )
}

async function systemFolders(adb: Device, path: string) {
  const rows: Entry[] = []
  function add(name: string, dir = true) {
    if (!name || name === '.' || name === '..' || name.includes('/')) return
    rows.push({ name, dir, mode: 0, bytes: 0, modified: 0 })
  }
  if (path === '/data') ['data', 'app', 'local'].forEach((name) => add(name))
  else if (path === '/data/local') add('tmp')
  else if (path === '/data/data') {
    for (const line of (await adb.shell('pm list packages')).split(/\r?\n/)) {
      const pkg = line.replace(/^package:/, '')
      if (packageId.test(pkg)) add(pkg)
    }
  } else if (path === '/data/app' || path.startsWith('/data/app/')) {
    const seen = new Set<string>()
    for (const line of (await adb.shell('pm list packages -f')).split(/\r?\n/)) {
      const prefix = 'package:' + path + '/'
      if (!line.startsWith(prefix)) continue
      const [name, ...rest] = line
        .slice(prefix.length)
        .replace(/\.apk=[^/]+$/, '.apk')
        .split('/')
      if (!seen.has(name)) add(name, rest.length > 0)
      seen.add(name)
    }
  }
  if (!rows.length) throw Error('目录不存在或无权访问')
  return { rows, partial: true }
}

export async function listFiles(adb: Device, input: string, recursive = false) {
  const path = remotePath(input, true)
  let result
  try {
    result = entries(
      (
        await adb.bin(['shell', '-T', await adb.fileCommand(path, directoryCommand(path, !recursive))])
      ).toString(),
      !recursive
    )
  } catch (error) {
    if (recursive || !/^\/data(?:\/|$)/.test(path) || !String(error).includes('无权访问')) throw error
    result = await systemFolders(adb, path)
  }
  if (!recursive) await addIcons(result.rows)
  return result
}
async function downloadVersion(path: string) {
  try {
    const stat = await lstat(path, { bigint: true })
    if (!stat.isFile()) throw Error('请选择普通文件')
    return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function commitDownload(temp: string, dest: string, version?: string) {
  const conflict = '目标文件已变化，请重新选择保存位置'
  if (version !== undefined) {
    if ((await downloadVersion(dest)) !== version) throw Error(conflict)
    await rename(temp, dest)
    return
  }
  // Publish a new file exclusively, even if another writer finishes during the pull.
  try {
    await link(temp, dest)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') throw Error(conflict)
    if (code !== 'ENOTSUP' && code !== 'EPERM' && code !== 'ENOSYS') throw error
    // Some removable volumes do not support hard links.
    await copyFile(temp, dest, constants.COPYFILE_EXCL)
  }
}

// Keep transfers even when Files hasn't mounted yet, including APK exports.
const histories = new Map<string, Map<string, Transfer>>()
export function transferring() {
  for (const history of histories.values()) {
    for (const row of history.values()) if (row.status === '传输中') return true
  }
  return false
}
export function clearTransfers(serial?: string) {
  if (serial === undefined) histories.clear()
  else histories.delete(serial)
}
export function transferHistory(serial: string) {
  return Array.from(histories.get(serial)?.values() ?? []).reverse()
}
export async function revealDownload(serial: string, id: string) {
  const row = histories.get(serial)?.get(id)
  if (row?.type !== '下载' || row.status !== '完成') throw Error('找不到这条下载记录')
  const path = row.destination
  if (!(await downloadVersion(path))) throw Error('下载文件已移动或删除')
  shell.showItemInFolder(path)
  return ''
}

const tempDirs = new Set<string>()
export async function apkStage(parent: string) {
  const dir = await mkdtemp(join(parent, '.hitools-apk-'))
  tempDirs.add(dir)
  return {
    dir,
    async close() {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 })
      tempDirs.delete(dir)
    }
  }
}
export function cleanFiles() {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* A system viewer may still hold the file. */
    }
  }
  tempDirs.clear()
}

export function fileTransfers(
  win: BrowserWindow,
  serial: string,
  adb: Device,
  confirm: (message: string) => Promise<boolean>
) {
  const history = histories.get(serial) ?? new Map<string, Transfer>()
  histories.set(serial, history)
  // One folder request owns a private staging tree. Expose only final paths,
  // and defer completion until the whole tree has been published.
  let group: { stage: string; parent: string; pending: Map<string, (ok: boolean) => void> } | undefined
  async function track(
    type: Transfer['type'],
    source: string,
    destination: string,
    size: number | undefined,
    task: (stage: (tmp: string, offset?: number) => void, event: Transfer) => Promise<string>
  ) {
    const event: Transfer = {
      type,
      id: randomUUID(),
      serial,
      source,
      destination: group ? join(group.parent, relative(group.stage, destination)) : destination,
      size,
      started: Date.now(),
      done: 0,
      status: '传输中'
    }
    const send = () => {
      if (win.isDestroyed() || histories.get(serial) !== history) return
      history.delete(event.id)
      history.set(event.id, event)
      if (history.size > 100) history.delete(history.keys().next().value!)
      win.webContents.send('adb:transfer', event)
    }
    send()
    let staging = '',
      offset = 0,
      reading = false
    const timer = setInterval(async () => {
      if (!staging || reading) return
      reading = true
      try {
        const completed = offset
        const done =
          type === '下载'
            ? (await lstat(staging)).size
            : Number(await adb.fileShell(staging, 'stat -c %s ' + quote(staging)))
        if (Number.isFinite(done) && event.status === '传输中') {
          event.done = completed + done
          send()
        }
      } catch {
        /* The temporary file may not exist yet. */
      } finally {
        reading = false
      }
    }, 450)
    try {
      const result = await task((temp, completed = 0) => {
        offset = completed
        staging = temp
      }, event)
      if (result && type === '上传') event.done = size ?? event.done
      if (result && group) {
        group.pending.set(event.id, (ok) => {
          if (!history.has(event.id)) return
          event.status = ok ? '完成' : '失败'
          event.ended = Date.now()
          send()
        })
        if (group.pending.size > 100) group.pending.delete(group.pending.keys().next().value!)
      } else event.status = result ? '完成' : '已取消'
      return result
    } catch (error) {
      event.status = '失败'
      throw error
    } finally {
      clearInterval(timer)
      if (event.status !== '传输中') event.ended = Date.now()
      send()
    }
  }
  async function prepareRemoval(path: string, listed?: string) {
    const target = quote(path)
    const stat = `stat -c '${fileVersionFormat}' ${target}`
    await adb.verifyTarget()
    const before = await adb.fileShell(path, stat)
    const mode = before.match(versionPattern)
    if (!mode || (listed && listed !== before)) throw Error('文件已变化，请刷新目录后重试')
    const type = parseInt(mode[1], 16) & 0xf000
    if (![0x4000, 0x8000, 0xa000].includes(type)) throw Error('不支持删除特殊文件')
    const directory = type === 0x4000
    const label = directory
      ? '文件夹 ' + path + ' 及其全部内容'
      : (type === 0xa000 ? '符号链接 ' : '文件 ') + path
    // Check lstat and remove in one device shell. Never recurse for files or links.
    const command = fileVersionGuard(path, before) + (directory ? 'rm -r ' : 'rm ') + target
    return { label, run: () => adb.mutateFile(path, command) }
  }
  async function remove(path: string, listed: string) {
    const item = await prepareRemoval(path, listed)
    if (!(await confirm('永久删除' + item.label + '？'))) return ''
    return item.run()
  }
  async function save(
    remote: string,
    dest: string,
    {
      localVersion,
      size,
      listed,
      apk
    }: {
      localVersion?: string
      size?: number
      listed?: string
      apk?: { user: string; id: string }
    }
  ) {
    async function verifySource() {
      if (!apk) return adb.verifyTarget()
      await checkPaths(adb, apk.id, apk.user, [remote])
    }
    const temp = join(dirname(dest), '.hitools-' + randomUUID() + '.tmp')
    return track('下载', remote, dest, size, async (stage, event) => {
      stage(temp)
      try {
        // A transport can be recycled while a picker is open or during a long pull.
        await verifySource()
        const source = await sourceVersion(adb, remote, listed)
        await adb.pull(remote, temp)
        const info = await lstat(temp)
        if (!info.isFile()) throw Error('设备文件类型已改变，请刷新目录')
        event.done = info.size
        if (size !== undefined && info.size !== size) throw Error('下载大小与设备列表不符，请刷新目录后重试')
        event.size = info.size
        await sourceVersion(adb, remote, source)
        await verifySource()
        await commitDownload(temp, dest, localVersion)
        return '已保存 ' + basename(dest)
      } finally {
        await rm(temp, { force: true, recursive: true })
      }
    })
  }
  async function download(remote: string, name: string, size?: number, listed?: string) {
    await adb.verifyTarget()
    const source = await sourceVersion(adb, remote, listed)
    const choice = await dialog.showSaveDialog(win, { defaultPath: basename(name) })
    if (choice.canceled) return ''
    return save(remote, choice.filePath, {
      localVersion: await downloadVersion(choice.filePath),
      size,
      listed: source
    })
  }
  async function folder(remote: string, listed?: string) {
    await adb.verifyTarget()
    const source = await sourceVersion(adb, remote, listed)
    const parent = await chooseDirectory()
    return parent ? saveFolder(remote, parent, source) : ''
  }
  async function chooseDirectory() {
    const choice = await dialog.showOpenDialog(win, {
      title: '选择下载位置',
      properties: ['openDirectory', 'createDirectory']
    })
    return choice.canceled ? undefined : choice.filePaths[0]
  }
  async function saveFolder(remote: string, parent: string, source: string) {
    async function copy(path: string, parent: string, expected?: string) {
      const dest = join(parent, localName(posix.basename(path)))
      await adb.verifyTarget()
      const directory = await sourceVersion(adb, path, expected)
      const listing = await listFiles(adb, path, true)
      if (listing.partial) throw Error('目录读取不完整，无法下载 ' + path)
      await adb.verifyTarget()
      // Never merge a device tree into an existing directory or follow a local symlink.
      await mkdir(dest)
      for (const row of listing.rows) {
        const file = child(path, row.name)
        if (row.dir) await copy(file, dest, row.version)
        else await save(file, join(dest, localName(row.name)), { size: row.bytes, listed: row.version })
      }
      await sourceVersion(adb, path, directory)
    }
    const name = localName(posix.basename(remote))
    const dest = join(parent, name)
    const exists = await lstat(dest).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (exists) throw Error('目标已存在，请选择其他下载位置')
    const stage = await mkdtemp(join(parent, '.hitools-'))
    group = { stage, parent, pending: new Map() }
    let published = false
    try {
      await copy(remote, stage, source)
      await adb.verifyTarget()
      // POSIX rename can replace an empty directory. Reserve the name
      // exclusively at commit time. Windows refuses an existing directory.
      const reserve = process.platform !== 'win32'
      if (reserve) await mkdir(dest)
      try {
        await rename(join(stage, name), dest)
      } catch (error) {
        if (reserve) await rmdir(dest).catch(() => {})
        throw error
      }
      published = true
      return '已下载文件夹 ' + name
    } finally {
      for (const finish of group.pending.values()) finish(published)
      group = undefined
      await rm(stage, { recursive: true, force: true })
    }
  }
  async function batch(action: 'delete' | 'download', parent: string, files: FileTarget[]) {
    if (!Array.isArray(files) || files.length < 2) throw Error('请选择多个文件')
    const base = remotePath(parent, true)
    const seen = new Set<string>()
    const targets = files.map((file) => {
      if (
        typeof file?.name !== 'string' ||
        seen.has(file.name) ||
        typeof file.dir !== 'boolean' ||
        !Number.isSafeInteger(file.bytes) ||
        file.bytes < 0 ||
        (file.version !== undefined &&
          (typeof file.version !== 'string' || !versionPattern.test(file.version))) ||
        (file.sourceVersion !== undefined && typeof file.sourceVersion !== 'string')
      )
        throw Error('无效的文件列表')
      seen.add(file.name)
      return { ...file, path: child(base, file.name) }
    })
    await adb.verifyTarget()
    const jobs: { name: string; run: () => Promise<string> }[] = []
    if (action === 'delete') {
      const labels: string[] = []
      for (const file of targets) {
        const item = await prepareRemoval(file.path, file.version)
        labels.push(item.label)
        jobs.push({ name: file.name, run: item.run })
      }
      const more = labels.length > 10 ? '\n另有 ' + (labels.length - 10) + ' 项' : ''
      const warning = '永久删除选中的 ' + jobs.length + ' 项？文件夹中的内容也将被删除。'
      if (!(await confirm(warning + '\n' + labels.slice(0, 10).join('\n') + more))) return null
    } else {
      const dest = await chooseDirectory()
      if (!dest) return null
      for (const file of targets) {
        jobs.push({
          name: file.name,
          run: async () => {
            const listed = file.sourceVersion ?? file.version
            if (file.dir) {
              await adb.verifyTarget()
              return saveFolder(file.path, dest, await sourceVersion(adb, file.path, listed))
            }
            return save(file.path, join(dest, localName(file.name)), { size: file.bytes, listed })
          }
        })
      }
    }
    let done = 0
    const errors: string[] = []
    for (const job of jobs) {
      try {
        await job.run()
        done++
      } catch (error) {
        errors.push(job.name + '（' + (error instanceof Error ? error.message : String(error)) + '）')
        if (!adb.isCurrent()) break
      }
    }
    const result = (action === 'delete' ? '已删除 ' : '已下载 ') + done + ' 项'
    const skipped = jobs.length - done - errors.length
    if (errors.length)
      throw Error(
        result +
          '，失败 ' +
          errors.length +
          ' 项' +
          (skipped ? '，已中止剩余 ' + skipped + ' 项' : '') +
          '：' +
          errors.join('、')
      )
    return result
  }
  async function open(remote: string, size?: number, listed?: string) {
    const name = localName(posix.basename(remote))
    if (
      !/\.(txt|log|csv|md|json|xml|png|gif|bmp|webp|jpe?g|pdf|wav|mp3|flac|mp4|mov|m4[av]|webm)$/i.test(name)
    )
      throw Error('请下载后选择打开方式')
    const dir = await mkdtemp(join(app.getPath('temp'), 'hitools-view-'))
    tempDirs.add(dir)
    const dest = join(dir, name)
    await save(remote, dest, { size, listed })
    const error = await shell.openPath(dest)
    if (error) throw Error(error)
    return '已用系统应用打开 ' + name
  }
  async function upload(path: string, files: string[]) {
    let completed = 0,
      skipped = 0
    async function push(file: string, dir: string) {
      const info = await lstat(file, { bigint: true })
      const dest = child(dir, basename(file))
      if (info.isDirectory()) {
        await adb.mutateFile(dest, 'mkdir ' + quote(dest))
        for (const name of await readdir(file)) await push(join(file, name), dest)
      } else if (info.isFile()) {
        const result = await track('上传', file, dest, Number(info.size), (stage) =>
          adb.upload(file, dest, info, () => confirm('覆盖 ' + dest + '？'), stage)
        )
        if (result) completed++
        else skipped++
      } else throw Error('不支持符号链接或特殊文件 ' + basename(file))
    }
    const failures: string[] = []
    for (const file of files) {
      try {
        await push(file, remotePath(path, true))
      } catch (e) {
        failures.push(basename(file) + ' · ' + (e as Error).message)
      }
    }
    if (failures.length) throw Error(failures.join('；'))
    if (!completed && skipped) return ''
    return (
      '上传完成' +
      (completed ? ' · ' + completed + ' 个文件' : '') +
      (skipped ? ' · 已跳过 ' + skipped + ' 个' : '')
    )
  }
  async function exportApk(paths: string[], info: Package, user: string, directory?: string) {
    const apk = { id: info.id, user }
    // Basic pm results may carry cached display data. Never treat it as the installed version.
    const fresh = info.partial ? undefined : info
    const remote = paths[0]
    const name = apkFileName(info.id, fresh, paths.length > 1)
    if (paths.length > 1) {
      const expected = directory ? undefined : await apkVersions(adb, paths)
      let dest: string
      if (directory) dest = join(directory, localName(name))
      else {
        const choice = await dialog.showSaveDialog(win, {
          title: '导出主包和全部分包',
          defaultPath: name,
          filters: [{ name: 'APK 拆分包归档', extensions: ['apks'] }]
        })
        if (choice.canceled || !choice.filePath) return ''
        dest = choice.filePath
      }
      const previous = await downloadVersion(dest)
      if (directory && previous !== undefined) throw Error('文件已存在，已保留原文件')
      return track(
        '下载',
        info.id + ' · ' + paths.length + ' 个 APK',
        dest,
        undefined,
        async (trackFile, event) => {
          const stage = await apkStage(dirname(dest))
          try {
            const result = await captureApks(adb, info.id, user, paths, stage.dir, {
              expected,
              onFile(file, offset, total) {
                event.size = total
                trackFile(file, offset)
              }
            })
            await checkPaths(adb, info.id, user, paths)
            await commitDownload(result.path, dest, previous)
            event.size = event.done = result.size
            return '已保存 ' + basename(dest) + '（共 ' + paths.length + ' 个 APK）'
          } finally {
            await stage.close()
          }
        }
      )
    }
    const size = fresh?.apkSize ?? Number(await adb.shell('stat -Lc %s ' + quote(remote)))
    if (!Number.isSafeInteger(size) || size <= 0) throw Error('无法确定 APK 大小，请刷新应用列表')
    if (directory) {
      const dest = join(directory, localName(name))
      if ((await downloadVersion(dest)) !== undefined) throw Error('文件已存在，已保留原文件')
      return save(remote, dest, { size, apk })
    }
    const source = await sourceVersion(adb, remote)
    const choice = await dialog.showSaveDialog(win, { defaultPath: basename(name) })
    if (choice.canceled) return ''
    const localVersion = await downloadVersion(choice.filePath)
    return save(remote, choice.filePath, { localVersion, size, listed: source, apk })
  }
  return { download, folder, upload, open, exportApk, remove, batch }
}
function localName(name: string) {
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    basename(name) !== name ||
    /[\0\r\n]/.test(name) ||
    (process.platform === 'win32' && /[:\\]/.test(name))
  )
    throw Error('无法保存此文件名')
  return name
}
