import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const serial = process.env.HITOOLS_ADB_SERIAL
if (!serial) throw Error('请通过 HITOOLS_ADB_SERIAL 指定已解锁的测试模拟器')
const profile = await mkdtemp(join(tmpdir(), 'hitools-adb-'))
const errors = []
const executablePath = process.env.HITOOLS_EXECUTABLE
const app = await electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
})
const page = await app.firstWindow()
page.setDefaultTimeout(15000)
page.on('pageerror', (e) => {
  errors.push(e)
  console.error(e)
})
page.on('console', (m) => {
  if (m.type() === 'error') console.error(m.text())
})
const scope = page.locator('.adb [role=tabpanel]:visible')
const tab = async (name) => {
  console.log(name)
  await page.getByRole('tab', { name, exact: true }).click()
}
const shot = async (name) => {
  await page.screenshot({ path: 'release/adb-' + name + '.png', scale: 'css' })
}
try {
  await page.getByRole('navigation').getByRole('button', { name: 'ADB 管理' }).click()
  await page.getByLabel('选择设备').selectOption(serial)
  await scope.getByText('Android 版本', { exact: true }).waitFor()
  await scope.getByText('API 级别').locator('..').getByText(/^\d+$/).waitFor()
  await shot('overview')
  await tab('文件')
  await scope.getByText('Download', { exact: true }).dblclick()
  assert.equal(await scope.getByLabel('设备路径').inputValue(), '/sdcard/Download')
  await scope.getByTitle('上一级').click()
  await scope.getByText('Download', { exact: true }).waitFor()
  await shot('files')
  await scope.getByTitle('上一级').click()
  await scope.getByText('sdcard', { exact: true }).waitFor()
  await scope.getByTitle('内部存储').click()
  await tab('应用')
  await scope.getByLabel('系统应用').check()
  await scope.getByPlaceholder('过滤名称或包名').fill('com.android.settings')
  await scope.getByText('com.android.settings', { exact: true }).dblclick()
  await page
    .getByRole('dialog')
    .getByText(/签名 MD5/)
    .waitFor()
  await shot('apps')
  assert.doesNotMatch(await page.locator('dialog pre').innerText(), /签名 MD5　—/)
  await page.keyboard.press('Escape')
  await tab('进程')
  await scope.getByText('system_server', { exact: true }).waitFor()
  await scope.getByLabel('仅应用进程').check()
  await scope.locator('tbody tr').first().waitFor()
  await tab('性能')
  await page.waitForFunction(() => document.querySelector('.adb-chart strong')?.textContent.includes('%'))
  await shot('performance')
  await tab('终端')
  await scope.locator('.xterm-screen').click()
  await page.keyboard.type('echo $((777+888))')
  await page.keyboard.press('Enter')
  await scope.locator('.xterm-rows').getByText('1665', { exact: true }).waitFor()
  await shot('shell')
  await tab('布局')
  const screen = scope.locator('.adb-image svg')
  await screen.waitFor()
  await screen.click()
  await scope.locator('.adb-attrs').getByText('bounds', { exact: true }).waitFor()
  if ((await page.locator('.shell').getAttribute('data-theme')) === 'light')
    await page.getByTitle('切换到深色').click()
  await page.waitForTimeout(250)
  await shot('layout')
  await tab('截屏')
  await scope.getByAltText('设备截图').waitFor()
  await scope.getByTitle('向右旋转').click()
  const file = join(profile, 'capture.png')
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, file)
  await scope.getByRole('button', { name: '保存' }).click()
  await scope.getByText('截图已保存').waitFor()
  assert.equal((await readFile(file)).toString('hex', 0, 8), '89504e470d0a1a0a')
  await tab('日志')
  await scope.locator('.adb-log div').first().waitFor()
  await scope.getByRole('button', { name: '暂停' }).click()
  await scope.getByPlaceholder('过滤', { exact: true }).fill('HiTools-no-such-line')
  assert.equal(await scope.locator('.adb-log div').count(), 0)
  await scope.getByPlaceholder('过滤', { exact: true }).clear()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 610))
  await page.waitForTimeout(200)
  await shot('narrow')
  assert.ok(await page.locator('.adb-head [role=tablist]').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await page.getByRole('navigation').getByRole('button', { name: 'JSON 格式化', exact: true }).click()
  assert.deepEqual(errors, [])
  console.log('ADB window OK')
} catch (err) {
  await shot('failure')
  console.log((await page.locator('.adb').innerText()).slice(-700))
  throw err
} finally {
  await app.close()
  await rm(profile, { recursive: true, force: true })
}
