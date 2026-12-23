import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const profile = await mkdtemp(join(tmpdir(), 'hitools-app-update-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const app = await electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', (error) => errors.push(error))
  await app.evaluate(({ app, shell }, dir) => {
    app.setPath('downloads', dir)
    const sha = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    const suffix =
      process.platform === 'darwin'
        ? 'macOS-' + (app.runningUnderARM64Translation ? 'arm64' : process.arch) + '.dmg'
        : process.platform === 'win32'
          ? 'Windows-x64.exe'
          : 'Linux-x64.AppImage'
    const name = 'HiTools-v99.10.0-' + suffix
    globalThis.fetch = async (url, { signal }) => {
      if (url.endsWith('/latest') && globalThis.limited) return new Response(null, { status: 403 })
      if (url.endsWith('/latest') && globalThis.current)
        return Response.json({ tag_name: 'v' + app.getVersion(), draft: false, prerelease: false })
      if (url.endsWith('/latest'))
        return Response.json({
          tag_name: 'v99.10.0',
          draft: false,
          prerelease: false,
          body: '## HiTools v99.10.0\n\n### 设备管理\n- 修复传输问题\n- <img src=x>',
          assets: [
            { name, size: 3 },
            { name: 'SHA256SUMS.txt', size: 120 }
          ]
        })
      if (url.endsWith('SHA256SUMS.txt')) return new Response(sha + '  ' + name)
      if (url.endsWith(name) && globalThis.slow)
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('a'))
              signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
            }
          })
        )
      if (url.endsWith(name)) return new Response('abc')
      throw Error('Unexpected URL')
    }
    shell.openPath = async (path) => {
      globalThis.opened = path
      return ''
    }
    shell.showItemInFolder = (path) => {
      globalThis.opened = path
    }
  }, profile)
  if (executablePath) {
    const reminder = page.getByRole('dialog', { name: 'HiTools 软件更新' })
    await page.bringToFront()
    await reminder.waitFor({ timeout: 12000 })
    await reminder.getByRole('button', { name: '稍后提醒' }).click()
  }
  await page.getByTitle('设置', { exact: true }).click()
  const button = (name) => page.getByRole('button', { name, exact: true })
  const auto = page.getByRole('switch', { name: '自动检查 HiTools 更新' })
  await auto.click()
  await app.evaluate(() => {
    globalThis.limited = true
  })
  await button('检查更新').click()
  await button('前往发布页').waitFor()
  await app.evaluate(() => {
    globalThis.limited = false
    globalThis.current = true
  })
  await button('检查更新').click()
  await page.getByText('已是最新版本').waitFor()
  await app.evaluate(() => {
    globalThis.current = false
  })
  await button('检查更新').click()
  await page.getByText('修复传输问题', { exact: false }).waitFor()
  assert.equal(await page.locator('dialog img[src=x]').count(), 0)
  await button('跳过此版本').click()
  await button('检查更新').waitFor()
  assert.equal(JSON.parse(await readFile(join(profile, 'app-updates.json'), 'utf8')).skipped, '99.10.0')
  await button('检查更新').click()
  await button('稍后提醒').click()
  await button('检查更新').waitFor()
  assert.notEqual(JSON.parse(await readFile(join(profile, 'app-updates.json'), 'utf8')).skipped, '99.10.0')
  await button('检查更新').click()
  await app.evaluate(() => {
    globalThis.slow = true
  })
  await button('立即下载').click()
  await page.getByText('33%', { exact: true }).waitFor()
  await button('后台下载').click()
  await page.getByRole('dialog', { name: '设置' }).getByRole('button', { name: '正在下载 33%' }).click()
  await button('取消下载').click()
  await button('立即下载').waitFor()
  await app.evaluate(() => {
    globalThis.slow = false
  })
  await button('立即下载').click()
  const open = button(process.platform === 'linux' ? '显示安装包' : '打开安装包')
  await open.waitFor()
  assert.equal(await app.evaluate(() => globalThis.opened), undefined)
  await button('稍后处理').click()
  await app.evaluate(() => {
    globalThis.limited = true
  })
  await button('检查更新').click()
  await page.getByText(/GitHub 请求受限/).waitFor()
  await page.getByRole('dialog', { name: '设置' }).getByRole('button', { name: '安装包已就绪' }).click()
  await open.click()
  await page.getByText('SHA-256 校验通过', { exact: false }).waitFor()
  const path = await app.evaluate(() => globalThis.opened)
  assert.equal(await readFile(path, 'utf8'), 'abc')
  await writeFile(path, 'abc!')
  await open.click()
  await page.getByText('安装包已变化或丢失', { exact: false }).waitFor()
  await page.reload()
  await page.getByTitle('设置', { exact: true }).click()
  assert.equal(await auto.getAttribute('aria-checked'), 'false')
  assert.deepEqual(errors, [])
  console.log('Update check, reminder actions, download, explicit open and preferences passed')
} finally {
  await app.close()
  await rm(profile, { recursive: true, force: true })
}
