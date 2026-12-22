import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const profile = await mkdtemp(join(tmpdir(), 'hitools-password-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
let app
try {
  app = await electron.launch({ executablePath, args, timeout: 15000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const side = (name) => page.getByRole('navigation').getByRole('button', { name, exact: true })
  const area = page.locator('.password-page')
  const result = area.getByLabel('生成结果', { exact: true })
  const button = (name) => area.getByRole('button', { name, exact: true })
  const tab = (name) => area.getByRole('tab', { name }).click()
  const shot = async (name) => {
    if (process.env.HITOOLS_SHOTS)
      await page.screenshot({ path: join(process.env.HITOOLS_SHOTS, name + '.png'), scale: 'css' })
  }
  await page.locator('.shell').waitFor()
  assert.ok(await side('密码生成器').isVisible(), 'missing password generator in navigation')
  await side('密码生成器').click()
  await result.waitFor()
  if (await page.getByTitle('切换到浅色').isVisible()) await page.getByTitle('切换到浅色').click()
  const initial = await result.textContent()
  assert.equal(initial.length, 20)
  await shot('password')
  await button('重新生成').click()
  const refreshed = await result.textContent()
  assert.notEqual(refreshed, initial)
  // Keep Chromium permissions, the preload bridge and IPC checks intact.
  // Intercept only the native write to avoid replacing the user's clipboard.
  await app.evaluate(({ clipboard }) => {
    clipboard.writeText = async (text) => {
      globalThis.copiedText = text
    }
  })
  async function clickCopy(target) {
    await target.waitFor()
    await app.evaluate(async ({ app, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (win.isFocused()) return
      const { once } = process.getBuiltinModule('node:events')
      const focused = once(win, 'focus', { signal: AbortSignal.timeout(5000) })
      // Like the JSON clipboard tests, activate the native app on macOS before checking IPC.
      app.focus({ steal: process.platform === 'darwin' })
      win.focus()
      await focused
    })
    await target.click()
  }
  async function checkCopy(expected) {
    await app.evaluate(() => {
      delete globalThis.copiedText
    })
    await clickCopy(button('复制密码'))
    await area.getByRole('button', { name: /已复制|复制失败/ }).waitFor()
    assert.ok(await button('已复制').isVisible(), 'password copy was rejected')
    assert.ok(
      await app.evaluate((_, value) => globalThis.copiedText === value, expected),
      'clipboard must receive the exact plaintext'
    )
  }
  await checkCopy(refreshed)
  await button('隐藏密码').click()
  assert.doesNotMatch(await result.textContent(), /[a-z0-9]/i)
  await checkCopy(refreshed)
  await button('显示密码').click()
  assert.equal(await result.textContent(), refreshed)
  for (const label of ['大写字母', '小写字母', '符号']) await area.getByLabel(label).uncheck()
  assert.ok(await area.getByLabel('数字').isDisabled())
  assert.match(await result.textContent(), /^[2346789]{20}$/)
  const length = area.getByRole('spinbutton')
  await length.fill('')
  await length.pressSequentially('129')
  await length.press('Enter')
  assert.equal(await length.inputValue(), '129')
  for (const invalid of ['129', '7', '8.5', '']) {
    await length.fill(invalid)
    await length.blur()
    assert.equal(await length.getAttribute('aria-invalid'), 'true')
    assert.match(await area.getByRole('alert').innerText(), /8.*128/)
    assert.ok(await button('复制密码').isDisabled())
    assert.ok(await button('重新生成').isDisabled())
    assert.equal(await result.count(), 0)
  }
  await area.getByRole('slider').fill('24')
  assert.equal(await length.inputValue(), '24')
  assert.equal((await result.textContent()).length, 24)
  assert.ok(await button('复制密码').isEnabled())
  await area.getByRole('spinbutton').fill('128')
  await area.getByRole('spinbutton').blur()
  assert.equal((await result.textContent()).length, 128)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 620))
  await page.getByTitle('切换到深色').click()
  assert.ok(await area.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await shot('password-long')
  await tab('易记密码')
  await area.getByLabel('分隔符').selectOption('_')
  await area.getByLabel('首字母大写').check()
  assert.match(await result.textContent(), /^[A-Z][a-z]*(_[A-Z][a-z]*){5}$/)
  await shot('password-words')
  await area.getByRole('slider').fill('10')
  assert.equal((await result.textContent()).split('_').length, 10)
  await shot('password-words-long')
  assert.ok(await area.evaluate((el) => el.scrollWidth <= el.clientWidth), 'long passphrase must wrap')
  await tab('PIN')
  assert.match(await result.textContent(), /^\d{6}$/)
  await length.fill('13')
  assert.ok(await button('复制密码').isDisabled())
  await tab('易记密码')
  assert.equal(await length.inputValue(), '10')
  await length.fill('11')
  assert.ok(await button('复制密码').isDisabled())
  await tab('PIN')
  assert.equal(await length.inputValue(), '6')
  await area.getByRole('slider').fill('4')
  assert.match(await result.textContent(), /^\d{4}$/)
  await shot('password-pin')
  await tab('随机密码')
  assert.match(await result.textContent(), /^[2346789]{128}$/)
  await side('ID 生成器').click()
  assert.equal(await area.locator('output').count(), 0)
  const uuid = page.locator('.page-host:visible')
  await uuid.getByRole('button', { name: '重新生成' }).click()
  const value = await uuid.getByLabel('当前 ID').textContent()
  assert.ok(value)
  await clickCopy(uuid.getByRole('button', { name: '复制', exact: true }))
  await uuid.getByRole('button', { name: '已复制' }).waitFor()
  assert.equal(await app.evaluate(() => globalThis.copiedText), value)
  await uuid.getByRole('button', { name: '生成列表' }).click()
  const batch = await uuid.getByLabel('生成列表结果').inputValue()
  assert.equal(batch.split('\n').length, 10)
  await clickCopy(uuid.getByRole('button', { name: '复制全部' }))
  assert.equal(await app.evaluate(() => globalThis.copiedText), batch)
  await app.evaluate(({ Menu }) => {
    const items = Menu.getApplicationMenu().items.flatMap((item) => item.submenu?.items ?? [])
    items.find((item) => item.label === '密码生成器').click()
  })
  await result.waitFor()
  await app.evaluate(({ clipboard }) => {
    clipboard.writeText = async () => {
      globalThis.writeFailed = true
      throw new Error('simulated clipboard write failure')
    }
  })
  await clickCopy(button('复制密码'))
  await button('复制失败').waitFor()
  assert.ok(await app.evaluate(() => globalThis.writeFailed))
  await page.evaluate(() => {
    crypto.getRandomValues = () => {
      throw new Error('unavailable')
    }
  })
  await button('重新生成').click()
  await area.getByRole('alert').waitFor()
  assert.ok(await button('复制密码').isDisabled())
  assert.deepEqual(errors, [])
  console.log('PASS password modes, refresh, masking, copy, length, menu, workspace cleanup and RNG failure')
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
