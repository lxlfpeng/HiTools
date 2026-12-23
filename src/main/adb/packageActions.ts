import { dialog, type BrowserWindow } from 'electron'
import type { Package, PackageAction, PackageResult } from '../../shared/adb'
import type { client } from './client'
import { packageId, quote } from './protocol'

const commands = {
  stop: 'am force-stop',
  enable: 'pm enable',
  disable: 'pm disable-user',
  clear: 'pm clear',
  uninstall: 'pm uninstall'
}
const titles: Record<PackageAction, string> = {
  launch: '启动',
  stop: '强制停止',
  enable: '启用',
  disable: '禁用',
  clear: '清除数据',
  exportApk: '导出 APK',
  uninstall: '卸载'
}

type Device = ReturnType<typeof client>

// A fallback read must not reintroduce statistics from before a successful clear.
export function clearCachedUsage(inventory: Map<string, Package> | undefined, id: string) {
  const item = inventory?.get(id)
  if (inventory && item) inventory.set(id, { ...item, dataSize: undefined, cacheSize: undefined })
}

export async function launcher(adb: Device, user: string, pkg: string) {
  const intent = '--user ' + user + ' -a android.intent.action.MAIN -c android.intent.category.LAUNCHER'
  const resolved = await adb.shell('cmd package resolve-activity --brief ' + intent + ' -p ' + pkg)
  const component = resolved.split(/\r?\n/).find((line) => line.startsWith(pkg + '/'))
  return component && intent + ' -n ' + quote(component)
}

// Both single and bulk actions have their confirmation and user checks at the call site.
export async function applyPackageAction(
  adb: Device,
  action: Exclude<PackageAction, 'exportApk'> | 'thaw',
  user: string,
  pkg: string
) {
  let output: string
  if (action === 'launch' || action === 'thaw') {
    const component = await launcher(adb, user, pkg)
    if (!component) throw Error('此应用没有可启动的桌面入口')
    await adb.checkUser(user)
    const start = action === 'thaw' ? 'am start -W ' : 'am start '
    output = await adb.packageShell(start + component, user)
  } else {
    output = await adb.packageShell(commands[action] + ' --user ' + user + ' ' + pkg, user)
  }
  if (/Failure|Exception|Error:|No activities found|aborted|Failed|Status: timeout/i.test(output))
    throw Error(output.slice(0, 500))
  if (action === 'clear' && user === '0') adb.clearedUsage.add(pkg)
  return action === 'launch' ? '已启动 ' + pkg : '操作成功'
}

export async function runPackageBatch(
  win: BrowserWindow,
  serial: string,
  adb: Device,
  exportApk: (pkg: string, folder: string) => Promise<string>,
  changeState: (pkg: string, action: 'enable' | 'disable') => Promise<string>,
  user: string,
  action: PackageAction,
  ids: string[],
  inventory: Map<string, Package>,
  isCurrent: () => boolean
): Promise<PackageResult | null> {
  if (
    !Object.hasOwn(titles, action) ||
    !Array.isArray(ids) ||
    ids.length < 2 ||
    ids.length > inventory.size ||
    new Set(ids).size !== ids.length
  )
    throw Error('无效的批量操作')
  const items = ids.map((id) => {
    if (typeof id !== 'string' || !packageId.test(id) || !inventory.has(id))
      throw Error('应用列表已变化，请刷新后重试')
    return inventory.get(id)!
  })
  const targets = items.filter((item) => {
    if (action === 'launch' || action === 'disable') return item.enabled
    if (action === 'enable') return !item.enabled && item.frozen === false
    return true
  })
  if (!targets.length) throw Error('没有可执行此操作的应用')
  const operation = titles[action]
  const skipped = items.length - targets.length
  await adb.checkUser(user)
  let folder: string | undefined
  if (action === 'exportApk') {
    const choice = await dialog.showOpenDialog(win, {
      title: '选择 APK 导出文件夹',
      properties: ['openDirectory', 'createDirectory']
    })
    if (choice.canceled || !choice.filePaths[0]) return null
    folder = choice.filePaths[0]
  } else {
    const systemCount = targets.filter((item) => item.system).length
    const detail = ['设备 ' + serial + '　Android 用户 ' + user]
    if (action === 'clear' || action === 'uninstall') detail.push('应用数据将被删除，此操作无法撤销。')
    if (systemCount) detail.push('包含 ' + systemCount + ' 个系统应用，操作可能影响设备正常运行。')
    if (skipped) detail.push('已排除 ' + skipped + ' 个不适用的应用。')
    if (action === 'enable' && items.some((item) => !item.enabled && item.frozen !== false))
      detail.push('已速冻和速冻状态未知的应用不会被启用。')
    for (const item of targets.slice(0, 10))
      detail.push((item.label ? item.label.replace(/[\r\n]/g, ' ').slice(0, 40) + '　' : '') + item.id)
    if (targets.length > 10) detail.push('另有 ' + (targets.length - 10) + ' 个应用')
    const answer = await dialog.showMessageBox(win, {
      type: 'warning',
      message: '确认对 ' + targets.length + ' 个应用执行“' + operation + '”？',
      detail: detail.join('\n'),
      buttons: [operation, '取消'],
      cancelId: 1,
      defaultId: 1
    })
    if (answer.response !== 0) return null
  }
  const completed: string[] = []
  const failures: string[] = []
  let interrupted = false
  for (const [index, item] of targets.entries()) {
    try {
      await adb.checkUser(user)
      if (win.isDestroyed() || !isCurrent()) throw Error('设备或应用列表已变化')
    } catch (e) {
      interrupted = true
      failures.push('已中止剩余 ' + (targets.length - index) + ' 项操作。' + String(e))
      break
    }
    win.webContents.send('adb:package-progress', {
      serial,
      user,
      operation,
      name: item.id,
      index: index + 1,
      total: targets.length
    })
    try {
      if (action === 'exportApk') await exportApk(item.id, folder!)
      else if (action === 'enable' || action === 'disable') await changeState(item.id, action)
      else await applyPackageAction(adb, action, user, item.id)
      completed.push(item.id)
      if (action === 'clear') clearCachedUsage(inventory, item.id)
      if (action === 'uninstall') inventory.delete(item.id)
    } catch (e) {
      failures.push(item.id + '　' + (e instanceof Error ? e.message : String(e)))
    }
  }
  // A profile can change during the last command too, with no next iteration to detect it.
  if (!interrupted) {
    try {
      await adb.checkUser(user)
    } catch (error) {
      interrupted = true
      failures.push(error instanceof Error ? error.message : String(error))
    }
  }
  const summary =
    operation +
    '成功 ' +
    completed.length +
    ' / ' +
    targets.length +
    ' 个应用' +
    (skipped ? '，跳过 ' + skipped + ' 个' : '')
  return { completed, failures, summary, interrupted }
}
