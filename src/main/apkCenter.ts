import { app, dialog, ipcMain, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { ruleKinds, type RuleCommand, type RuleResponse } from '../shared/apk.ts'
import { ruleStore, localCustomRules, parseCustom, readBounded } from './apkRules.ts'
import { requireValid, decodePack } from './apkSources.ts'
import { checkRelease, downloadPack } from './apkUpdates.ts'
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
  ipcMain.handle('apk:rules', (event) => {
    authorize(event)
    return store.snapshot()
  })
  let writing = false
  async function run(win: BrowserWindow, cmd: RuleCommand): Promise<RuleResponse> {
    const done = async (message: string) => ({ center: await store.center(), message, changed: true })
    if (cmd.op === 'list') return { center: await store.center() }
    if (cmd.op === 'save') {
      await store.saveCustom(cmd.rules, cmd.customId)
      return done('自定义规则已保存')
    }
    const kind = cmd.kind
    requireValid(kind === 'custom' || ruleKinds.includes(kind))
    const filters = [{ name: 'HiTools 规则', extensions: ['json'] }]
    if (cmd.op === 'export') {
      const result = await dialog.showSaveDialog(win, { filters, defaultPath: 'hitools-' + kind + '.json' })
      if (result.canceled || !result.filePath) return {}
      const data =
        kind === 'custom'
          ? { schema: 1, rules: (await store.center()).custom }
          : (await store.read(kind)).current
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
    if (release.version <= current.version) return { message: '当前已是最新版本' }
    if (cmd.op === 'check') return { available: release, message: '发现新版本' }
    const candidate = await downloadPack(kind, release)
    await store.change(kind, candidate)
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
