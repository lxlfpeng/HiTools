import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron as electron } from 'playwright-core'

// Phones require explicit observation mode. Never send Android input outside disposable emulators.
const observe = process.argv[4] === '--observe'
const [first, second] = process.argv.slice(2)
assert.ok(first && second && first !== second)
if (!observe) assert.ok([first, second].every((id) => /^emulator-\d+$/.test(id)))
const adb = (serial, ...args) =>
  execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 12000 })
const inSettings = (serial) =>
  /com\.android\.settings\//.test(
    adb(serial, 'shell', 'dumpsys window | grep -E "mCurrentFocus|mFocusedApp"')
  )
if (!observe)
  for (const serial of [first, second]) {
    assert.equal(adb(serial, 'shell', 'getprop', 'ro.kernel.qemu').trim(), '1')
    assert.equal(adb(serial, 'shell', 'getprop', 'sys.boot_completed').trim(), '1')
    adb(serial, 'shell', 'am start -W -a android.settings.SETTINGS')
    assert.ok(inSettings(serial), serial + ' 需要进入设置页面')
  }
const profile = await mkdtemp(join(tmpdir(), 'hitools-pair-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const app = await electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
})
try {
  const page = await app.firstWindow()
  await page.getByRole('navigation').getByRole('button', { name: 'ADB 管理' }).click()
  async function cast(serial) {
    await page.getByLabel('选择设备').selectOption(serial, { timeout: 10000 })
    const next = app.waitForEvent('window', { timeout: 10000 })
    await page.getByRole('button', { name: '实时投屏' }).click()
    const win = await next.catch(async (e) => {
      const info = await page.locator('.adb-info').allTextContents()
      throw Error(info.join(' ') || e.message)
    })
    if (observe)
      await win.evaluate(() => {
        for (const name of ['pointerdown', 'keydown', 'keyup', 'wheel', 'click'])
          window.addEventListener(
            name,
            (e) => {
              if (e.target instanceof Element && e.target.closest('video,header')) {
                e.preventDefault()
                e.stopImmediatePropagation()
              }
            },
            { capture: true, passive: false }
          )
      })
    await win.waitForFunction(() => document.querySelector('[title="投屏工具"]:enabled,[role=alert]'), null, {
      timeout: 24000
    })
    assert.equal(await win.getByRole('alert').count(), 0, await win.locator('body').innerText())
    console.log(serial === first ? 'source' : 'peer', await win.locator('.cast-live').innerText())
    return win
  }
  const a = await cast(first)
  const b = await cast(second)
  await a.getByTitle('投屏工具').click()
  if (observe) {
    await a.waitForFunction(
      (id) =>
        Array.from(document.querySelectorAll('.cast-tools input')).some((el) => el.ariaLabel?.endsWith(id)),
      second,
      { timeout: 5000 }
    )
    await a.getByRole('dialog').getByTitle('关闭').click()
    const tracks = await Promise.all(
      [a, b].map((win) =>
        win.evaluateHandle(() => document.querySelector('video').srcObject.getVideoTracks()[0])
      )
    )
    await delay(30000)
    for (const track of tracks) {
      assert.equal(await track.evaluate((t) => t.readyState), 'live')
      await track.dispose()
    }
    console.log('双真机并行投屏 30 秒和同步目标识别通过')
  } else {
    await a.getByRole('checkbox', { name: new RegExp(second) }).check({ timeout: 4000 })
    await a.getByText('开始同步').click()
    await b.getByTitle('停止操作').waitFor({ timeout: 4000 })
    await a.getByTitle('主页').click()
    await delay(1800)
    for (const serial of [first, second]) assert.ok(!inSettings(serial), serial + ' 未响应主页键')
    await b.getByTitle('停止操作').click()
    await a.getByTitle('停止操作').waitFor({ state: 'hidden', timeout: 4000 })
    adb(second, 'shell', 'am start -W -a android.settings.SETTINGS')
    assert.ok(inSettings(second))
    await a.getByTitle('主页').click()
    await delay(1000)
    assert.ok(inSettings(second), '停止同步后不应接收到主页键')
    console.log('双模拟器同步与停止验证通过')
  }
  await a.close()
  await b.close()
} finally {
  await app.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows())
      if (win.webContents.getURL().endsWith('#cast')) win.destroy()
  })
  await app.close()
  await rm(profile, { recursive: true, force: true })
}
