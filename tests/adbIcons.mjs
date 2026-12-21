// Pass two or more installed user packages known to have distinct icons.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

const serial = process.env.HITOOLS_ADB_SERIAL
const ids = process.argv.slice(2)
assert.ok(serial && ids.length >= 2, '请指定 HITOOLS_ADB_SERIAL 和至少两个图标不同的用户应用包名')
const profile = await mkdtemp(join(tmpdir(), 'hitools-icons-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
let app
try {
  app = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(75000)
  await page.getByRole('navigation').getByRole('button', { name: 'ADB 管理' }).click()
  await page.getByLabel('选择设备').selectOption(serial)
  await page.getByRole('tab', { name: '应用', exact: true }).click()
  const panel = page.locator('.adb [role=tabpanel]:visible')
  const icons = panel.locator('[data-package] img')
  await icons.first().waitFor()
  await panel.locator('button:enabled').filter({ hasText: '安装 APK' }).waitFor()
  const stats = await icons.evaluateAll(async (images, ids) => {
    await Promise.all(images.map((image) => image.decode()))
    const png = images.filter((image) => image.src.startsWith('data:image/png;base64,'))
    const selected = png.filter((image) => ids.includes(image.closest('[data-package]').dataset.package))
    return {
      total: images.length,
      png: png.length,
      unique: new Set(png.map((image) => image.src)).size,
      selected: selected.length,
      distinct: new Set(selected.map((image) => image.src)).size
    }
  }, ids)
  console.log(stats)
  assert.equal(stats.selected, ids.length, '指定应用缺少 PNG 图标')
  assert.equal(stats.distinct, ids.length, '不同应用被显示为相同图标')
  if (process.env.HITOOLS_ICON_SCREENSHOT) {
    await panel.screenshot({ path: process.env.HITOOLS_ICON_SCREENSHOT, scale: 'css' })
  }
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
