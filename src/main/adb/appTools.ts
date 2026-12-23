import type { AppTools } from '../../shared/adb'
import type { client } from './client'
import { packageId, quote } from './protocol'

type Tool = 'appTools' | 'grantPermission' | 'revokePermission' | 'startActivity' | 'appSettings' | 'deepLink'

export function parseTools(line: string, pkg: string): AppTools {
  const data = JSON.parse(line)
  if (data?.id !== pkg || !Array.isArray(data.permissions) || !Array.isArray(data.activities))
    throw Error('应用信息不匹配，请刷新重试')
  const permissions: AppTools['permissions'] = []
  const activities: AppTools['activities'] = []
  for (const item of data.permissions) {
    if (typeof item?.name !== 'string' || !packageId.test(item.name) || typeof item.granted !== 'boolean')
      continue
    permissions.push({
      name: item.name,
      label: typeof item.label === 'string' ? item.label.slice(0, 160) : item.name,
      granted: item.granted,
      fixed: item.fixed !== false
    })
  }
  for (const item of data.activities) {
    if (
      item?.exported !== true ||
      typeof item.name !== 'string' ||
      !item.name ||
      /[\s/\p{Cc}]/u.test(item.name)
    )
      continue
    activities.push({
      name: item.name,
      enabled: item.enabled === true,
      allowed: item.allowed === true,
      permission: typeof item.permission === 'string' ? item.permission : undefined
    })
  }
  return { permissions, activities }
}

export async function appTool(
  adb: ReturnType<typeof client>,
  read: (user: string, pkg: string) => Promise<AppTools>,
  action: Tool,
  arg: string,
  user: string
) {
  if (arg.length > 16384) throw Error('参数过长')
  const request = action === 'appTools' || action === 'appSettings' ? [arg, ''] : JSON.parse(arg)
  if (
    !Array.isArray(request) ||
    request.length !== 2 ||
    !request.every((x) => typeof x === 'string') ||
    !packageId.test(request[0])
  )
    throw Error('无效的应用参数')
  const [pkg, value] = request as string[]
  await adb.checkUser(user)
  async function query() {
    const result = await read(user, pkg)
    await adb.checkUser(user)
    return result
  }
  async function execute(cmd: string) {
    // am can report an unresolved intent only on stderr while exiting successfully.
    const result = await adb.packageShell(cmd.startsWith('am ') ? cmd + ' 2>&1' : cmd, user)
    if (
      /^(?:Error\b|Failure|Exception|SecurityException|Permission Denial|Status:\s*(?!ok\b)\w+)|unable to resolve|not exported/im.test(
        result
      )
    )
      throw Error(result.slice(0, 500))
  }
  const start = 'am start -W --user ' + user
  if (action === 'appSettings') {
    await execute(start + ' -a android.settings.APPLICATION_DETAILS_SETTINGS -d package:' + pkg)
    return '已打开应用设置'
  }
  if (action === 'deepLink') {
    if (!/^[a-z][a-z0-9+.-]*:[^\s\p{Cc}]+$/iu.test(value) || !URL.canParse(value))
      throw Error('请输入有效的 URI')
    await execute(start + ' -a android.intent.action.VIEW -d ' + quote(value) + ' -p ' + pkg)
    return '已向 ' + pkg + ' 发送跳转请求'
  }
  const tools = await query()
  if (action === 'appTools') return tools
  if (action === 'startActivity') {
    const activity = tools.activities.find((item) => item.name === value)
    if (!activity?.enabled || !activity.allowed) throw Error('此 Activity 不允许外部启动或已禁用')
    await execute(start + ' -n ' + quote(pkg + '/' + activity.name))
    return '已启动 ' + activity.name
  }
  const permission = tools.permissions.find((item) => item.name === value)
  if (!permission || permission.fixed) throw Error('此权限不可修改')
  const grant = action === 'grantPermission'
  if (permission.granted === grant) return tools
  await execute('pm ' + (grant ? 'grant' : 'revoke') + ' --user ' + user + ' ' + pkg + ' ' + permission.name)
  const updated = await query()
  if (updated.permissions.find((item) => item.name === value)?.granted !== grant)
    throw Error('权限变更未生效，请检查手机系统限制')
  return updated
}
