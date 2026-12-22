import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import {
  intervals,
  projectUrl,
  type CheckStatus,
  type Interval,
  ruleKinds,
  type RuleCommand,
  type RuleResponse
} from '../shared/apk.ts'
import { checkDue, ruleStore, localCustomRules, parseCustom, readBounded } from './apkRules.ts'
import { validVersion, requireValid, decodePack } from './apkSources.ts'
import { checkRelease, downloadPack } from './apkUpdates.ts'
import { mkdir } from 'node:fs/promises'
import { atomicWrite } from './atomic.ts'

export function installApkCenter(getWindow: () => BrowserWindow | null, profile: string) {
  const store = ruleStore({
    bundled: join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build'), 'apk-rules'),
    profile,
    custom: () => localCustomRules(profile)
  })
  const authorize = (event: Electron.IpcMainInvokeEvent) => {
    const win = getWindow()
    if (!win || event.senderFrame !== win.webContents.mainFrame) throw Error('Invalid sender')
    return win
  }
  ipcMain.handle('apk:project', async (event, value: unknown) => {
    const win = authorize(event)
    const url = projectUrl(value)
    if (!win.isFocused() || !url) throw Error('无效的项目链接')
    await shell.openExternal(url)
  })
  ipcMain.handle('apk:rules', (event) => {
    authorize(event)
    return store.snapshot()
  })
  const file = join(profile, 'apk-rules', 'checks.json')
  let status: CheckStatus = { interval: 'off', last: 0, updates: {}, failed: [] }
  const ready = readBounded(file, 8192)
    .then((raw) => {
      const value = JSON.parse(raw)
      if (typeof value.interval !== 'string' || !Object.hasOwn(intervals, value.interval)) return
      const next: CheckStatus = {
        interval: value.interval,
        last: Number.isSafeInteger(value.last) ? value.last : 0,
        updates: {},
        failed: []
      }
      for (const kind of ruleKinds) {
        const update = value.updates?.[kind]
        if (update) {
          validVersion(update)
          next.updates[kind] = update
        }
        if (value.failed?.includes(kind)) next.failed.push(kind)
      }
      status = next
    })
    .catch(() => {})
  let pending = Promise.resolve()
  function persist(next: CheckStatus) {
    status = next
    getWindow()?.webContents.send('apk:checks', next)
    pending = pending
      .catch(() => {})
      .then(async () => {
        await mkdir(join(profile, 'apk-rules'), { recursive: true })
        await atomicWrite(file, (f) => f.writeFile(JSON.stringify(next)))
      })
    return pending
  }
  let running = false
  async function check(startup: boolean) {
    await ready
    const start = status
    if (running || !checkDue(start.interval, start.last, startup, Date.now())) return
    running = true
    try {
      const next: CheckStatus = {
        interval: start.interval,
        last: Date.now(),
        updates: { ...start.updates },
        failed: []
      }
      const upstream = checkRelease('pack')
      await Promise.all(
        ruleKinds.map(async (kind) => {
          try {
            const { version, revision } = await (kind === 'sdk' ? checkRelease(kind) : upstream)
            const { current } = await store.read(kind)
            if (version > current.version) next.updates[kind] = { version, revision }
            else delete next.updates[kind]
          } catch {
            next.failed.push(kind)
          }
        })
      )
      if (status === start) await persist(next)
    } finally {
      running = false
    }
  }
  const tick = (startup = false) => {
    void check(startup).catch(() => {})
  }
  tick(true)
  setInterval(tick, 60_000).unref()
  async function schedule(interval: Interval) {
    requireValid(typeof interval === 'string' && Object.hasOwn(intervals, interval))
    const previous = status
    try {
      await persist({ interval, last: 0, updates: {}, failed: [] })
    } catch (error) {
      status = previous
      getWindow()?.webContents.send('apk:checks', previous)
      throw error
    }
    tick()
  }
  let writing = false
  async function run(win: BrowserWindow, cmd: RuleCommand): Promise<RuleResponse> {
    const done = async (message: string) => ({ center: await store.center(), message, changed: true })
    await ready
    if (cmd.op === 'schedule') {
      await schedule(cmd.interval)
      return { status, message: '已保存检查频率' }
    }
    if (cmd.op === 'list') return { center: await store.center(), status }
    if (cmd.op === 'status') return { status }
    if (cmd.op === 'save') {
      await store.saveCustom(cmd.rules, cmd.customId)
      return done('自定义规则已保存')
    }
    const kind = cmd.kind
    async function clearReminder() {
      if (kind === 'custom' || (!status.updates[kind] && !status.failed.includes(kind))) return
      const updates = { ...status.updates }
      delete updates[kind]
      await persist({ ...status, updates, failed: status.failed.filter((k) => k !== kind) }).catch(() => {})
    }
    requireValid(kind === 'custom' || ruleKinds.includes(kind))
    const filters = [{ name: 'HiTools 规则', extensions: ['json'] }]
    if (cmd.op === 'export') {
      // Snapshot the data before asking for a destination. The fallback empty
      // list used for analysis is not a valid backup of an unreadable file.
      const data = kind === 'custom' ? await store.customBackup() : (await store.read(kind)).current
      const result = await dialog.showSaveDialog(win, { filters, defaultPath: 'hitools-' + kind + '.json' })
      if (result.canceled || !result.filePath) return {}
      await atomicWrite(result.filePath, (f) => f.writeFile(JSON.stringify(data, null, 2) + '\n'))
      return { message: '已导出规则' }
    }
    if (cmd.op === 'import') {
      const result = await dialog.showOpenDialog(win, { filters, properties: ['openFile'] })
      if (result.canceled || !result.filePaths[0]) return {}
      const raw = await readBounded(result.filePaths[0], kind === 'custom' ? 512 * 1024 : 24 * 1024 * 1024)
      if (kind === 'custom') {
        const incoming = parseCustom(raw)
        const { custom, customId } = await store.center()
        requireValid(customId !== 'invalid', '自定义规则不可读取，请先检查 custom.json')
        const merged = new Map([...custom, ...incoming].map((r) => [r.type + ':' + r.name, r]))
        const overwrite = custom.length + incoming.length - merged.size
        const confirm = await dialog.showMessageBox(win, {
          type: 'question',
          message: '导入 ' + incoming.length + ' 条自定义规则？',
          detail: '同类型同特征的 ' + overwrite + ' 条将被替换，其余规则保留。',
          buttons: ['导入', '取消'],
          cancelId: 1,
          defaultId: 1
        })
        if (confirm.response !== 0) return {}
        await store.saveCustom([...merged.values()], customId)
      } else {
        const pack = JSON.parse(raw)
        decodePack(kind, pack)
        const confirm = await dialog.showMessageBox(win, {
          type: 'question',
          message: '切换到规则版本 ' + pack.version + '？',
          detail: '请仅导入可信来源的规则包。当前版本将保留用于回退。',
          buttons: ['导入', '取消'],
          cancelId: 1,
          defaultId: 1
        })
        if (confirm.response !== 0) return {}
        await store.change(kind, pack)
        await clearReminder()
      }
      return done('导入成功')
    }
    requireValid(kind !== 'custom')
    if (cmd.op === 'rollback' || cmd.op === 'reset') {
      await store.change(kind, cmd.op)
      return done(cmd.op === 'reset' ? '已恢复内置规则' : '已回退到上个版本')
    }
    requireValid(cmd.op === 'check' || cmd.op === 'update')
    const release = await checkRelease(kind)
    const { current } = await store.read(kind)
    if (release.version <= current.version) {
      await clearReminder()
      return { message: '当前已是最新版本' }
    }
    if (cmd.op === 'check') return { available: release, message: '发现新版本' }
    const candidate = await downloadPack(kind, release)
    await store.change(kind, candidate)
    await clearReminder()
    return done('已更新到最新版本')
  }
  ipcMain.handle('apk:manage', async (event, cmd: RuleCommand): Promise<RuleResponse> => {
    const win = authorize(event)
    if (writing) return { error: '正在处理其他规则操作' }
    writing = true
    try {
      return await run(win, cmd)
    } catch (e) {
      if (e instanceof SyntaxError) return { error: '无法读取规则 JSON，请检查格式' }
      const message = e instanceof Error ? e.message : ''
      return {
        error: /[\u4e00-\u9fff]/.test(message)
          ? message
          : cmd.op === 'check' || cmd.op === 'update'
            ? '更新失败，请检查网络或稍后重试。'
            : '操作失败，请检查文件内容和访问权限。'
      }
    } finally {
      writing = false
    }
  })
}
