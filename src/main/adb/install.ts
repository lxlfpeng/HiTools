import { basename } from 'node:path'
import type { client } from './client'
import type { AdbResults } from '../../shared/adb'

export async function installApks(
  adb: ReturnType<typeof client>,
  user: string,
  files: string[],
  progress: (name: string, index: number) => void
): Promise<AdbResults['install']> {
  if (!files.length) return ''
  if (!files.every((file) => /\.apk$/i.test(file))) throw Error('请选择 APK 文件')
  const completed: string[] = []
  const failures: string[] = []
  for (const [i, file] of files.entries()) {
    try {
      await adb.checkUser(user)
      progress(basename(file), i + 1)
    } catch (e) {
      failures.push(
        '已中止剩余 ' + (files.length - i) + ' 项安装。' + (e instanceof Error ? e.message : String(e))
      )
      break
    }
    try {
      const result = await adb.text(['install', '-r', '--user', user, file], 180000)
      if (!result.includes('Success')) throw Error(result || '安装失败')
      completed.push(basename(file))
    } catch (e) {
      failures.push(basename(file) + ' ' + String(e))
    }
  }
  const summary = '已安装 ' + completed.length + ' / ' + files.length + ' 个应用'
  if (failures.length) return { summary, completed, failures }
  return files.length === 1 ? '安装成功' : summary
}
