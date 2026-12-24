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
  await page.getByRole('navigation').getByRole('button', { name: '设备管理' }).click()
  await page.getByLabel('选择设备').selectOption(serial)
  await scope.getByText('Android 版本', { exact: true }).waitFor()
  await scope.getByText('API 级别').locator('..').getByText(/^\d+$/).waitFor()
  await shot('overview')
  await tab('文件')
  await scope.locator('.device-list').getByText('sdcard', { exact: true }).dblclick()
  await scope.locator('.device-list').getByText('Download', { exact: true }).dblclick()
  await scope.locator('.luna-path-bar-item').filter({ hasText: 'Download' }).waitFor()
  assert.equal(await scope.getByLabel('设备路径').inputValue(), '/sdcard/Download')
  await scope.getByTitle('上一级').click()
  await scope.locator('.device-list').getByText('Download', { exact: true }).waitFor()
  await shot('files')
  await scope.getByTitle('上一级').click()
  await scope.locator('.device-list').getByText('sdcard', { exact: true }).waitFor()
  await scope.locator('.device-list').getByText('sdcard', { exact: true }).dblclick()
  await tab('应用')
  await scope.getByLabel('系统应用').check()
  await scope.getByTitle('列表视图').click()
  await scope.getByPlaceholder('过滤名称或包名').fill('com.android.settings')
  await scope.getByText('com.android.settings', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '应用信息', exact: true }).click()
  await page
    .getByRole('dialog')
    .getByText(/签名 MD5/)
    .waitFor()
  await shot('apps')
  assert.match(await page.locator('dialog [title="复制签名 MD5"]').innerText(), /[a-f0-9]{32}/i)
  await page.keyboard.press('Escape')
  await tab('进程')
  await scope.getByText('system_server', { exact: true }).waitFor()
  await scope.getByLabel('仅显示应用').check()
  await scope.locator('tbody tr').first().waitFor()
  await tab('性能')
  await page.waitForFunction(() =>
    document.querySelector('.device-performance .luna-performance-monitor-value')?.textContent.includes('%')
  )
  await shot('performance')
  await tab('终端')
  await scope.locator('.xterm-screen').click()
  await page.keyboard.type('echo $((777+888))')
  await page.keyboard.press('Enter')
  // WebGL renders into a canvas. Read the selected terminal text without changing the system clipboard.
  await app.evaluate(({ clipboard, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    globalThis.restoreCopy = [clipboard.writeText, win.isFocused]
    win.isFocused = () => true
    clipboard.writeText = async (text) => {
      globalThis.terminalCopy = text
    }
  })
  try {
    const term = scope.locator('.xterm-screen')
    for (let i = 0; i < 10; i++) {
      await page.waitForTimeout(250)
      await term.click({ button: 'right' })
      await page.getByRole('menuitem', { name: '全选' }).click()
      await term.click({ button: 'right' })
      await page.getByRole('menuitem', { name: '复制' }).click()
      if (await app.evaluate(() => globalThis.terminalCopy?.includes('1665'))) break
    }
    assert.ok(await app.evaluate(() => globalThis.terminalCopy?.includes('1665')))
    await term.click()
  } finally {
    await app.evaluate(({ clipboard, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      ;[clipboard.writeText, win.isFocused] = globalThis.restoreCopy
      delete globalThis.restoreCopy
      delete globalThis.terminalCopy
    })
  }
  await shot('shell')
  await tab('布局')
  const screen = scope.locator('canvas.luna-image-viewer-image')
  await screen.waitFor()
  await scope.locator('button[title="保存 XML"]:enabled').waitFor()
  await screen.click()
  await scope.locator('.inspect-detail').getByText('组件范围', { exact: true }).waitFor()
  if ((await page.locator('.shell').getAttribute('data-theme')) === 'light')
    await page.getByTitle('切换到深色').click()
  await page.waitForTimeout(250)
  await shot('layout')
  await tab('概览')
  await scope.getByTitle('截图', { exact: true }).click()
  await scope.getByAltText('设备截图').waitFor()
  await scope.getByTitle('向右旋转').click()
  const file = join(profile, 'capture.png')
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
  }, file)
  await scope.getByRole('button', { name: '保存' }).click()
  await scope.getByText('截图已保存').waitFor()
  assert.equal((await readFile(file)).toString('hex', 0, 8), '89504e470d0a1a0a')
  await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
  await tab('日志')
  await scope.locator('.adb-log .luna-virtual-list-items .luna-logcat-message').first().waitFor()
  await scope.getByRole('button', { name: '暂停' }).click()
  await scope.getByPlaceholder('过滤', { exact: true }).fill('HiTools-no-such-line')
  await scope
    .locator('.adb-log .luna-virtual-list-items .luna-logcat-message')
    .first()
    .waitFor({ state: 'hidden' })
  assert.equal(await scope.locator('.adb-log .luna-virtual-list-items .luna-logcat-message').count(), 0)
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
