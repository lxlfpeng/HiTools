import { drop } from './fixtures/cast-drop.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { _electron as electron } from 'playwright-core'

const profile = await mkdtemp(join(tmpdir(), 'hitools-cast-'))
const real = process.env.HITOOLS_ADB_SERIAL
const serial = real || 'cast-test'
if (!real) {
  const adb = join(profile, 'adb')
  await writeFile(adb, '#!/usr/bin/env node\n' + (await readFile('tests/fixtures/cast-adb.mjs', 'utf8')), {
    mode: 0o755
  })
  await writeFile(join(profile, 'adb-path.txt'), adb)
}
const executablePath = process.env.HITOOLS_EXECUTABLE
const app = await electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
})
const errors = []
app.on('window', (page) => {
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('script-src')) console.error(m.text())
  })
})
try {
  const page = await app.firstWindow()

  if (!real)
    await app.evaluate(({ app, clipboard, dialog }, profile) => {
      app.setPath('pictures', profile)
      globalThis.castText = ''
      dialog.showMessageBox = async (_win, options) => {
        globalThis.installPrompt = options.detail
        if (globalThis.delayInstall) await new Promise((r) => (globalThis.acceptInstall = r))
        return { response: options.detail.includes('decline.apk') ? 1 : 0 }
      }
      clipboard.readText = async () => globalThis.castText
      clipboard.writeText = async (text) => {
        globalThis.castText = text
      }
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [profile + '/saved.json'] })
      dialog.showSaveDialog = async (_w, options) => ({
        canceled: false,
        filePath: profile + '/saved.' + options.filters[0].extensions[0]
      })
    }, profile)
  await page.getByRole('navigation').getByRole('button', { name: 'ADB 管理' }).click()
  await page.getByLabel('选择设备').selectOption(serial, { timeout: 10000 })
  const open = page.getByRole('button', { name: '实时投屏' })
  assert.equal(await open.count(), 1, 'ADB 工具栏应提供实时投屏')
  const next = app.waitForEvent('window')
  await open.click()
  const cast = await next
  const ready = async () => {
    await cast.waitForFunction(
      () => document.querySelector('video')?.videoWidth || document.querySelector('[role=alert]'),
      null,
      { timeout: 26000 }
    )
    assert.equal(await cast.locator('[role=alert]').count(), 0, await cast.locator('body').innerText())
    console.log(await cast.locator('video').evaluate((v) => [v.videoWidth, v.videoHeight]))
  }
  await ready()
  await cast.getByTitle('置顶').click()
  assert.equal(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isAlwaysOnTop())),
    true
  )
  if (!real) {
    assert.ok(
      await cast
        .locator('video')
        .evaluate((v) => v.clientWidth === innerWidth && document.body.scrollWidth === innerWidth),
      '画面应铺满可用宽度'
    )
    await assert.rejects(page.evaluate(() => window.desktop.adb.run('cast-test', 'openCast', 'stale')))
    await assert.rejects(cast.evaluate(() => window.desktop.adb.run('', 'devices')))
    await cast.locator('video').click()
    await cast.keyboard.press('a')
    await cast.getByTitle('主页').click()
    const box = await cast.locator('video').boundingBox()
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2
    await cast.mouse.move(x, y)
    await cast.mouse.down()
    await cast.mouse.move(x, y + 35)
    await cast.mouse.up()
    await cast.mouse.wheel(0, 100)
    for (let i = 0; i < 100; i++) {
      if ((await readFile(join(profile, 'control'))).length >= 237) break
      await delay(20)
    }
    const manual = '你好，HiTools 🧰\n' + '汉'.repeat(400)
    await cast.getByTitle('输入文本').click({ timeout: 3000 })
    const field = cast.getByRole('textbox', { name: '发送内容' })
    const send = cast.getByRole('button', { name: '发送到设备' })
    assert.ok(await send.isDisabled())
    await field.fill('文'.repeat(20001))
    assert.ok(await send.isDisabled())
    await field.fill(manual)
    if (process.env.CAST_TEXT_PREVIEW)
      await cast.screenshot({ path: process.env.CAST_TEXT_PREVIEW, scale: 'css' })
    await send.click()
    const manualBytes = Buffer.from(manual)
    for (let i = 0; i < 60; i++) {
      if ((await readFile(join(profile, 'control'))).includes(manualBytes)) break
      await delay(30)
    }
    const sent = await readFile(join(profile, 'control'))
    const offset = sent.indexOf(manualBytes)
    assert.ok(offset >= 237 + 14)
    const pasted = sent.subarray(offset - 14, offset + manualBytes.length)
    assert.equal(pasted[0], 9)
    assert.equal(pasted[9], 1)
    assert.equal(pasted.readUInt32BE(10), manualBytes.length)
    assert.deepEqual(pasted.subarray(14), manualBytes)
    assert.equal(await app.evaluate(() => globalThis.castText), '')
    await writeFile(join(profile, 'rotate'), '')
    await cast.getByTitle('返回').click()
    await cast.waitForFunction(
      () => document.querySelector('video').videoWidth === 320 && innerWidth > innerHeight,
      null,
      { timeout: 5000 }
    )
    await cast.getByTitle('全屏').click()
    await cast.getByTitle('退出全屏').waitFor({ timeout: 5000 })
    await cast.keyboard.press('Escape')
    await cast.getByTitle('全屏').waitFor({ timeout: 5000 })
    await cast.getByTitle('投屏设置').click()
    assert.ok(
      await cast
        .getByRole('dialog')
        .evaluate((el) => Math.abs(el.getBoundingClientRect().top * 2 + el.offsetHeight - innerHeight) < 2),
      '设置应在窗口居中'
    )
    await cast.getByLabel('最长边').selectOption('720')
    await cast.getByLabel('视频码率').selectOption('4')
    await cast.getByLabel('帧率上限').selectOption('30')
    assert.equal(await cast.getByLabel('播放设备声音').count(), 1, '投屏设置应提供音频开关')
    assert.equal(await cast.getByLabel('录制设备声音').count(), 1)
    assert.equal(await cast.getByLabel('录制设备声音').isChecked(), false)
    await cast.getByLabel('充电时保持唤醒').check()
    await cast.getByLabel('播放设备声音').check()
    await cast.getByLabel('双向同步文本剪贴板').check()
    await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
    await cast.waitForFunction(() => document.querySelector('video').videoWidth === 160, null, {
      timeout: 10000
    })
    await ready()
    const data = await readFile(join(profile, 'control'))
    assert.equal(data[0], 2)
    assert.equal(data[1], 0)
    assert.equal(data[33], 1)
    assert.equal(data.readUInt32BE(66), 29)
    assert.equal(data.readUInt32BE(94), 3)
    assert.equal(data[121], 0)
    assert.equal(data[153], 2)
    assert.equal(data[185], 1)
    assert.equal(data[216], 3)
    assert.match(
      await readFile(join(profile, 'cmd'), 'utf8'),
      /max_size=720 video_bit_rate=4000000 max_fps=30/
    )
    assert.match(await readFile(join(profile, 'cmd'), 'utf8'), /stay_awake=true/)
    await cast.getByTitle('音频播放中').click({ timeout: 5000 })
    await cast.getByTitle('已静音').click({ timeout: 5000 })
    await cast.getByTitle('音频播放中').waitFor({ timeout: 5000 })
    await cast.getByTitle('熄屏投屏').click()
    await cast.getByTitle('点亮设备屏幕').click()
    await cast.getByTitle('保存截图').click()
    await cast.getByText('截图已保存').waitFor({ timeout: 5000 })
    assert.equal((await readFile(join(profile, 'saved.png'))).readUInt32BE(16), 160)
    const [shot] = await page.evaluate(() => window.desktop.adb.run('', 'captureHistory'))
    assert.ok(shot.kind === 'image' && shot.saved && shot.width === 160)
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#cast'))
      win.isFocused = () => true
      win.emit('focus')
    })
    await delay(550)
    await app.evaluate(() => {
      globalThis.castText = 'computer ➜ phone'
    })
    for (let i = 0; i < 60; i++) {
      if ((await readFile(join(profile, 'control'))).includes('computer ➜ phone')) break
      await delay(50)
    }
    const input = await readFile(join(profile, 'control'))
    assert.ok(input.includes(Buffer.from([10, 0, 10, 2])))
    assert.ok(input.includes(Buffer.from('computer ➜ phone')))
    await writeFile(join(profile, 'clipboard'), 'phone ➜ computer')
    await cast.getByTitle('返回').click()

    for (let i = 0; i < 40 && (await app.evaluate(() => globalThis.castText)) !== 'phone ➜ computer'; i++)
      await delay(50)
    assert.equal(await app.evaluate(() => globalThis.castText), 'phone ➜ computer')
    await cast.getByTitle('开始录屏').click()
    await cast.getByTitle('停止录屏').click({ timeout: 5000 })
    await cast.getByText('无声录屏已保存').waitFor({ timeout: 5000 })
    assert.equal((await readFile(join(profile, 'saved.mp4'))).toString('ascii', 4, 8), 'ftyp')
    assert.equal((await page.evaluate(() => window.desktop.adb.run('', 'recordings'))).length, 1)
    await cast.getByTitle('音频播放中').click()
    await cast.getByTitle('已静音').waitFor({ timeout: 4000 })
    await cast.getByTitle('投屏设置').click()
    await cast.getByLabel('录制设备声音').check()
    const offsetControl = cast.getByRole('slider', { name: '录屏声音偏移' })
    assert.equal(await offsetControl.count(), 1)
    assert.equal(await offsetControl.inputValue(), '0')
    await offsetControl.press('ArrowLeft')
    assert.equal(await offsetControl.inputValue(), '-5')
    await cast.getByRole('button', { name: '归零' }).click()
    assert.equal(await offsetControl.inputValue(), '0')
    await offsetControl.fill('-75')
    await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
    await cast.getByTitle('开始带声音录屏').click({ timeout: 8000 })
    await cast.getByTitle('停止录屏').waitFor({ timeout: 5000 })
    await delay(750)
    await cast.getByTitle('停止录屏').click()
    await cast.getByText('带声音录屏已保存').waitFor({ timeout: 5000 })
    const voiced = await readFile(join(profile, 'saved.mp4'))
    for (const code of ['vide', 'soun', 'avc1', 'mp4a']) assert.ok(voiced.includes(Buffer.from(code)), code)
    const library = await page.evaluate(() => window.desktop.adb.run('', 'recordings'))
    assert.equal(library.length, 2)
    assert.ok(library[1].audio && library[1].saved)
    const preview = await page.evaluate(
      (url) =>
        new Promise((resolve, reject) => {
          const video = document.createElement('video')
          const timer = setTimeout(() => reject(Error('录屏未能加载')), 5000)
          video.onloadeddata = () => {
            clearTimeout(timer)
            resolve([video.videoWidth, video.videoHeight, video.duration])
            video.removeAttribute('src')
            video.load()
          }
          video.onerror = () => reject(Error(video.error.message))
          video.src = url
        }),
      library[1].url
    )
    assert.deepEqual(preview.slice(0, 2), [160, 320])
    assert.ok(preview[2] > 0.5)
    await cast.getByTitle('已静音').click()
    await cast.getByTitle('音频播放中').click({ timeout: 5000 })
    await writeFile(join(profile, 'disconnect'), '')
    await cast.getByTitle('最近任务').click()
    await cast.getByRole('alert').waitFor({ timeout: 5000 })
    assert.ok(await cast.getByTitle('电源').isDisabled())
    await cast.getByText(/秒后重连/).waitFor({ timeout: 1500 })
    await cast.getByText('暂停重连').click({ timeout: 1500 })
    await delay(2300)
    assert.ok(await cast.getByRole('alert').isVisible())
    await cast.getByText('恢复自动重连').click()
    await cast.getByRole('alert').waitFor({ state: 'detached', timeout: 12000 })
    await ready()
    await cast.getByTitle('已静音').waitFor({ timeout: 4000 })
    // Replacing a transport must not send a server or input to another phone.
    const starts = () => readFile(join(profile, 'starts'), 'utf8')
    const before = await starts()
    await writeFile(join(profile, 'wrong'), '')
    await writeFile(join(profile, 'new-id'), '')
    // Let the toolbar's four-second poll update both the UI and the main process.
    // A competing IPC scan here can invalidate either request.
    await cast.getByRole('alert').waitFor({ timeout: 9000 })
    await cast.getByText(/设备身份不符/).waitFor({ timeout: 10000 })
    assert.equal(await starts(), before)
    await rm(join(profile, 'wrong'))
    // The first probe invalidates the cached mismatched identity. The fresh
    // probe follows after backoff (8 s + 15 s if the prior connection was brief).
    await cast.waitForFunction(() => document.querySelector('video').videoWidth > 0, null, { timeout: 30000 })
    assert.equal((await starts()).at(-1), '3')
    await page.getByLabel('选择设备').selectOption('second')
    const nextWindow = app.waitForEvent('window', { timeout: 8000 })
    await open.click()
    const other = await nextWindow
    await other.waitForFunction(() => document.querySelector('video')?.videoWidth === 160, null, {
      timeout: 10000
    })
    assert.match(
      await readFile(join(profile, 'other-cmd'), 'utf8'),
      /audio=false.*clipboard_autosync=false.*max_size=1280/
    )
    assert.equal(await cast.locator('video').evaluate((v) => v.videoWidth), 160)
    assert.equal(await other.getByTitle('置顶', { exact: true }).count(), 1)
    assert.doesNotMatch(await readFile(join(profile, 'other-cmd'), 'utf8'), /stay_awake=true/)
    // The owner now selects the other phone. A drop still belongs to this cast.
    await drop(profile, cast, ['decline.apk'])
    await cast.getByText('正在处理 APK 安装…').waitFor({ state: 'hidden', timeout: 5000 })
    await drop(profile, cast, ['Demo APK.APK'])
    await cast.getByText('安装成功').waitFor({ timeout: 5000 })
    assert.match(await app.evaluate(() => globalThis.installPrompt), /cast-test.*10/s)
    const installed = () => readFile(join(profile, 'installs'), 'utf8')
    const args = JSON.parse(await installed())
    const copy = args.at(-1)
    assert.notEqual(copy, join(profile, 'Demo APK.APK'))
    assert.equal(await readFile(join(profile, 'installedContent'), 'utf8'), 'mock')
    await assert.rejects(readFile(copy), { code: 'ENOENT' })
    assert.deepEqual(
      [...args.slice(0, -1), basename(copy)],
      ['-t', '3', 'install', '-r', '--user', '10', 'Demo APK.APK']
    )
    await app.evaluate(() => {
      globalThis.delayInstall = true
    })
    await drop(profile, cast, ['cancel.apk'])
    for (let i = 0; i < 80 && !(await app.evaluate(() => !!globalThis.acceptInstall)); i++) await delay(30)
    await writeFile(join(profile, 'user-switch'), '')
    await app.evaluate(() => {
      globalThis.delayInstall = false
      globalThis.acceptInstall()
    })
    await cast.getByText(/Android 用户已切换/).waitFor({ timeout: 5000 })
    await rm(join(profile, 'user-switch'))
    assert.equal((await installed()).trim().split('\n').length, 1)
    await other.getByTitle('主页').click()
    for (let i = 0; i < 50; i++) {
      if (
        await readFile(join(profile, 'other-control')).then(
          (b) => b.length >= 28,
          () => false
        )
      )
        break
      await delay(30)
    }
    assert.equal((await readFile(join(profile, 'other-control'))).readUInt32BE(2), 3)
    const tools = async (win) => win.getByTitle('投屏工具').click({ timeout: 4000 })
    const stop = async (win) => win.getByTitle('停止操作').click({ timeout: 4000 })
    const bytes = async (name) => (await readFile(join(profile, name))).length
    await tools(cast)
    await cast.getByLabel('Pixel · second').check({ timeout: 4000 })
    await cast.getByText('开始同步').click()
    await other.getByTitle('停止操作').waitFor({ timeout: 4000 })
    await cast.getByTitle('输入文本').click()
    await cast.getByRole('textbox', { name: '发送内容' }).fill('不应转发')
    await cast.getByRole('button', { name: '发送到设备' }).click()
    assert.ok(await other.getByTitle('输入文本').isDisabled())
    await cast.locator('video').click()
    await cast.getByTitle('主页').click()
    await cast.getByTitle('电源').click()
    await stop(other)
    await cast.getByTitle('停止操作').waitFor({ state: 'hidden', timeout: 4000 })
    await cast.getByTitle('主页').click()
    await delay(200)
    const mirrored = await readFile(join(profile, 'other-control'))
    assert.equal(mirrored.length, 120, '仅同步授权期间的触摸和导航键')
    assert.deepEqual([mirrored[28], mirrored[29], mirrored[61]], [2, 0, 1])
    assert.equal(mirrored.readUInt16BE(46), 160)
    assert.equal(mirrored.readUInt16BE(48), 320)
    await tools(cast)
    await cast.getByText('开始记录操作').click()
    await cast.getByTitle('停止操作').waitFor({ timeout: 4000 })
    await cast.locator('video').click()
    await cast.getByTitle('主页').click()
    await cast.keyboard.press('a')
    await stop(cast)
    await tools(cast)
    const original = await readFile(join(profile, 'control'))
    await cast.getByText('在当前设备回放 · 4 条').click({ timeout: 4000 })
    for (let i = 0; i < 100 && (await bytes('control')) < original.length + 92; i++) await delay(30)
    const replayed = await readFile(join(profile, 'control'))
    assert.deepEqual(
      replayed.subarray(original.length),
      original.subarray(-120, -28),
      '触摸与导航键回放应保留原始控制消息，排除普通键盘输入'
    )
    assert.equal(await bytes('other-control'), mirrored.length)
    await tools(cast)
    await cast.getByText('导出操作').click()
    await cast.getByText('操作已导出').waitFor({ timeout: 3000 })
    const file = JSON.parse(await readFile(join(profile, 'saved.json'), 'utf8'))
    assert.deepEqual(
      file.events.map((e) => e[1]),
      ['down', 'up', 'keyDown', 'keyUp']
    )
    await cast.getByText('清空操作').click()
    const importedBefore = await bytes('control')
    await cast.getByText('导入操作').click()
    await cast.getByText(/已导入，请确认/).waitFor({ timeout: 3000 })
    assert.equal(await bytes('control'), importedBefore)
    await cast.getByText('在当前设备回放 · 4 条').click()
    for (let i = 0; i < 100 && (await bytes('control')) < importedBefore + 92; i++) await delay(30)
    assert.equal(await bytes('control'), importedBefore + 92)
    await cast.close()
    await page.getByLabel('选择设备').selectOption(serial)
    await writeFile(join(profile, 'no-audio'), '')
    const reopened = app.waitForEvent('window', { timeout: 10000 })
    await open.click()
    const restored = await reopened
    await restored.getByTitle('音频不可用').waitFor({ timeout: 10000 })
    await restored.waitForFunction(() => document.querySelector('video')?.videoWidth === 160, null, {
      timeout: 10000
    })
    assert.match(
      await readFile(join(profile, 'cmd'), 'utf8'),
      /audio=true.*clipboard_autosync=true.*max_size=720 video_bit_rate=4000000 max_fps=30/
    )
    assert.match(await readFile(join(profile, 'cmd'), 'utf8'), /stay_awake=true/)
    await restored.getByTitle('开始无声录屏').waitFor({ timeout: 3000 })
    assert.equal((await page.evaluate(() => window.desktop.adb.run('', 'recordings'))).length, 2)
    await restored.getByTitle('取消置顶').waitFor({ timeout: 3000 })
    assert.ok(
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isAlwaysOnTop()))
    )
    await restored.getByTitle('取消置顶').click()
    await restored.getByTitle('置顶', { exact: true }).waitFor({ timeout: 3000 })
    await restored.getByTitle('熄屏投屏').click()
    await restored.locator('video').hover()
    await restored.mouse.down()
    await delay(100)
    await restored.close()
    await delay(250)
    const messages = await readFile(join(profile, 'control'))
    assert.deepEqual(Array.from(messages.subarray(-68, -66)), [10, 0], '熄屏投屏应先关屏')
    assert.deepEqual(Array.from(messages.subarray(-66, -64)), [2, 0], '拖动应发出按下动作')
    assert.deepEqual(Array.from(messages.subarray(-34, -32)), [2, 1], '关窗时应松开未完成的触点')
    assert.deepEqual(Array.from(messages.subarray(-2)), [10, 2], '关闭熄屏投屏时应恢复手机显示')
    await other.close()
    await rm(join(profile, 'no-audio'))
    await page.getByRole('tab', { name: '投屏', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.cast-view video')?.videoWidth === 160, null, {
      timeout: 10000
    })
    assert.equal(await page.locator('.cast-view [title="置顶"],.cast-view [title="取消置顶"]').count(), 0)
    await page.getByTitle('投屏设置').click()
    assert.ok(await page.getByLabel('录制设备声音').isChecked())
    assert.equal(await page.getByRole('slider', { name: '录屏声音偏移' }).inputValue(), '-75')
    await page.getByLabel('播放设备声音').uncheck()
    await page.getByRole('button', { name: '应用并重连', exact: true }).click()
    await page.getByTitle('开始带声音录屏').click({ timeout: 8000 })
    await page.getByText('有声录制中').waitFor({ timeout: 5000 })
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = async () => ({ canceled: true })
    })
    await page.getByTitle('停止录屏').click()
    await page.getByText('带声音录屏已保留在「概览 → 媒体记录」').waitFor({ timeout: 5000 })
    const retained = await page.evaluate(() => window.desktop.adb.run('', 'recordings'))
    assert.equal(retained.length, 3)
    assert.ok(retained[2].audio && !retained[2].saved)
    await page.getByTitle('输入文本', { exact: true }).click()
    await page.getByRole('textbox', { name: '发送内容' }).fill('只发给当前设备')
    await page.getByRole('button', { name: '发送到设备' }).click()
    await drop(profile, page, ['no.txt'])
    await page.getByText(/请.*APK 文件/).waitFor({ timeout: 4000 })
    await drop(profile, page, ['one.apk', 'two.apk'])
    await page.getByText('已安装 2 / 2 个应用').waitFor({ timeout: 5000 })
    assert.equal((await installed()).trim().split('\n').length, 3)
    assert.ok((await readFile(join(profile, 'control'))).includes(Buffer.from('只发给当前设备')))
    await drop(profile, page, ['good.apk', 'bad.apk'])
    await page.getByText(/已安装 1 \/ 2 个应用.*bad\.apk/s).waitFor({ timeout: 5000 })
    assert.equal((await installed()).trim().split('\n').length, 5)
    await tools(page)
    for (const key of ['触摸坐标', '控件边界', '性能悬浮窗'])
      await page.getByLabel(key, { exact: true }).check()
    await page.getByRole('dialog').getByTitle('关闭').click()
    const overlay = page.locator('.cast-overlay')
    await page.locator('.cast-boundaries path').waitFor({ timeout: 6000 })
    await overlay.getByText(/CPU 40%.*内存 60%/).waitFor({ timeout: 6000 })
    await overlay.getByText(/投屏 .*FPS.*Mbps/).waitFor({ timeout: 5000 })
    await page.locator('.cast-view video').hover()
    await overlay.getByText(/设备坐标.*X 5[34]\d.*Y 10[78]\d/).waitFor({ timeout: 4000 })
    if (process.env.HITOOLS_CAST_PREVIEW) await page.screenshot({ path: process.env.HITOOLS_CAST_PREVIEW })
    await page.getByRole('tab', { name: '概览', exact: true }).click()
    assert.equal(await page.locator('.cast-view').count(), 0)
    await page.getByRole('tab', { name: '投屏', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.cast-view video')?.videoWidth === 160, null, {
      timeout: 10000
    })
    await page.getByTitle('开始带声音录屏').click()
    await page.getByText('有声录制中').waitFor({ timeout: 5000 })
    const otherStarts = await starts()
    await page.getByLabel('选择设备').selectOption('second')
    await page.getByRole('tab', { name: '概览', selected: true, exact: true }).waitFor({ timeout: 3000 })
    assert.equal(await page.locator('.cast-view').count(), 0)
    assert.equal(await starts(), otherStarts, '切换设备不应自动开始投屏')
    await page.waitForFunction(
      async () => (await window.desktop.adb.run('', 'recordings')).length === 4,
      null,
      { timeout: 4000 }
    )
    const detached = await page.evaluate(async () => (await window.desktop.adb.run('', 'recordings')).at(-1))
    assert.ok(detached.audio && !detached.saved)
    assert.equal(detached.serial, 'cast-test')
    await writeFile(join(profile, 'legacy-fail'), '')
    await page.getByRole('tab', { name: '投屏', exact: true }).click()
    await page.getByText(/旧版 Android 投屏服务未能输出首帧/).waitFor({ timeout: 6000 })
    await page.getByText('恢复自动重连').waitFor({ timeout: 3000 })
    const failed = await starts()
    await delay(2400)
    assert.equal(await starts(), failed, '设备不兼容时不能循环推送服务端')
    await page.getByRole('tab', { name: '概览', exact: true }).click()
  }
  if (real) {
    await cast.close()
    await page.getByRole('tab', { name: '投屏', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.cast-view video')?.videoWidth > 0, null, {
      timeout: 22000
    })
    await page.getByTitle('投屏工具').click({ timeout: 5000 })
    for (const key of ['触摸坐标', '控件边界', '性能悬浮窗'])
      await page.getByLabel(key, { exact: true }).check()
    await page.getByRole('dialog').getByTitle('关闭').click()
    await page.locator('.cast-view video').hover()
    await page
      .locator('.cast-overlay')
      .getByText(/设备坐标.*X/)
      .waitFor({ timeout: 8000 })
    await page
      .locator('.cast-overlay')
      .getByText(/CPU .*内存 \d+%/)
      .waitFor({ timeout: 10000 })
    await page.locator('.cast-boundaries path').waitFor({ timeout: 32000 })
    await page.getByRole('tab', { name: '概览', exact: true }).click()
    console.log('内嵌画面、设备坐标、性能与控件边界已验证')
  }
  assert.deepEqual(errors, [])
} finally {
  if (!real)
    await app.evaluate(({ dialog, BrowserWindow }) => {
      for (const win of BrowserWindow.getAllWindows())
        if (win.webContents.getURL().endsWith('#cast')) win.destroy()
      dialog.showMessageBoxSync = () => 1
    })
  await app.close()
  await rm(profile, { recursive: true, force: true })
}
