import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, symlink, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { Input, BufferSource, MP4 } from 'mediabunny'
import { dirname, join } from 'node:path'
import { _electron as electron } from 'playwright-core'
import { drop } from './fixtures/cast-drop.mjs'

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await delay(50)
  }
  assert.fail('超时等待 ' + check)
}

async function setup(t, marker, seed) {
  const profile = await mkdtemp(join(tmpdir(), 'hitools-cast-regression-'))
  const file = (name) => join(profile, name)
  const bytes = (name) =>
    readFile(file(name)).catch((e) => {
      if (e.code === 'ENOENT') return Buffer.alloc(0)
      throw e
    })
  const adb = file('adb')
  await writeFile(adb, '#!/usr/bin/env node\n' + (await readFile('tests/fixtures/cast-adb.mjs', 'utf8')), {
    mode: 0o755
  })
  await writeFile(file('adb-path.txt'), adb)
  if (marker) await writeFile(file(marker), '')
  if (seed) await seed(file)
  const executablePath = process.env.HITOOLS_EXECUTABLE
  const app = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
  })
  const proc = app.process()
  t.after(async () => {
    if (proc.exitCode === null && !proc.signalCode) {
      await app
        .evaluate(({ dialog, BrowserWindow }) => {
          dialog.showMessageBoxSync = () => 1
          for (const w of BrowserWindow.getAllWindows())
            if (w.webContents.getURL().endsWith('#cast')) w.destroy()
        })
        .catch(() => {})
      await app.close()
    }
    await rm(profile, { recursive: true, force: true })
  })
  const page = await app.firstWindow()
  await app.evaluate(({ app, clipboard, dialog }, profile) => {
    app.setPath('temp', profile)
    app.setPath('pictures', profile)
    globalThis.castText = ''
    clipboard.readText = async () => globalThis.castText
    clipboard.writeText = async (text) => {
      globalThis.castText = text
    }
    dialog.showSaveDialog = async () => ({ canceled: true })
    dialog.showMessageBox = async () =>
      new Promise((resolve) => {
        globalThis.accept = () => resolve({ response: 0 })
      })
  }, profile)
  await page.getByRole('navigation').getByRole('button', { name: '设备管理' }).click()
  const open = async (serial) => {
    await page.getByLabel('选择设备').selectOption(serial, { timeout: 10000 })
    const next = app.waitForEvent('window', { timeout: 10000 })
    await page.getByRole('button', { name: '实时投屏' }).click()
    const win = await next
    win.setDefaultTimeout(8000)
    await win.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
    return win
  }
  const cast = await open('cast-test')
  async function enable(win, label) {
    const prev = (await bytes('starts')).length
    await win.getByTitle('投屏设置').click()
    await win.getByLabel(label).check()
    await win.getByRole('button', { name: '应用并重连', exact: true }).click()
    await until(async () => (await bytes('starts')).length > prev)
    await win.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
  }
  async function record() {
    await enable(cast, '录制设备声音')
    await cast.getByTitle('开始带声音录屏').click()
    await cast.getByTitle('停止录屏').waitFor()
    await delay(500)
  }
  const quit = async () => {
    await app.evaluate(({ app }) => {
      setImmediate(() => app.quit())
    })
    try {
      await until(() => proc.exitCode !== null)
      assert.equal(proc.exitCode, 0)
    } finally {
      if (proc.exitCode === null) {
        proc.kill()
        await new Promise((resolve) => proc.once('exit', resolve))
      }
    }
  }
  return { profile, file, bytes, app, page, open, cast, enable, record, quit }
}

test('投屏窗口同步配色和明暗模式，切换时保留视频与已打开的设置', async (t) => {
  const { page, cast, bytes } = await setup(t)
  const starts = await bytes('starts')
  await cast.getByTitle('投屏设置').click()
  await page.getByTitle('设置', { exact: true }).click()
  const settings = page.getByRole('dialog', { name: '设置', exact: true })
  const apply = cast.getByRole('button', { name: '应用并重连' })
  for (const [mode, palette, color] of [
    ['浅色', '翡翠绿', 'rgb(7, 132, 94)'],
    ['深色', '翡翠绿', 'rgb(84, 214, 167)'],
    ['深色', '活力橙', 'rgb(255, 171, 112)']
  ]) {
    await settings.getByText(mode, { exact: true }).click()
    await settings.getByRole('radio', { name: palette }).check()
    await until(async () => (await apply.evaluate((el) => getComputedStyle(el).backgroundColor)) === color)
    assert.equal(await cast.locator('video').evaluate((el) => el.videoWidth > 0), true)
  }
  assert.deepEqual(await bytes('starts'), starts)
})

test('切换焦点不会把 A 的剪贴板发给 B，仍可主动粘贴和同步新文本', async (t) => {
  const { app, bytes, open, cast, enable } = await setup(t)
  await enable(cast, '双向同步文本剪贴板')
  const other = await open('second')
  await enable(other, '双向同步文本剪贴板')
  const focus = async (index) => {
    await app.evaluate(({ BrowserWindow }, n) => {
      const wins = BrowserWindow.getAllWindows()
        .filter((w) => w.webContents.getURL().endsWith('#cast'))
        .sort((a, b) => a.id - b.id)
      for (const [i, w] of wins.entries()) {
        w.isFocused = () => i === n
        w.emit(i === n ? 'focus' : 'blur')
      }
    }, index)
    await delay(700)
  }
  const copy = (text) =>
    app.evaluate((_, value) => {
      globalThis.castText = value
    }, text)
  await focus(1)
  await focus(0)
  await copy('only-for-A')
  await until(async () => (await bytes('control')).includes('only-for-A'))
  await focus(1)
  assert.ok(!(await bytes('other-control')).includes('only-for-A'))
  await other.locator('video').press('Control+v')
  await until(async () => (await bytes('other-control')).includes('only-for-A'))
  await copy('only-for-B')
  await until(async () => (await bytes('other-control')).includes('only-for-B'))
})

test(
  '主窗口取消关闭会继续录制，确认放弃后重开没有录屏或临时文件',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { app, cast, record, profile } = await setup(t)
    await record()
    const temporaryMovies = async () => (await readdir(profile)).filter((f) => /^hitools-.*\.mp4$/.test(f))
    assert.equal((await temporaryMovies()).length, 1)
    const close = (response) =>
      app.evaluate(({ BrowserWindow, dialog }, response) => {
        dialog.showMessageBoxSync = (_, options) => {
          globalThis.promptText = options.message
          return response
        }
        BrowserWindow.getAllWindows()
          .find((w) => !w.webContents.getURL().endsWith('#cast'))
          .close()
        return globalThis.promptText
      }, response)
    assert.match(await close(0), /放弃录屏/)
    await cast.getByTitle('停止录屏').waitFor()
    assert.match(await close(1), /放弃录屏/)
    await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 0))
    const next = app.waitForEvent('window', { timeout: 8000 })
    await app.evaluate(({ app }) => {
      app.emit('activate')
    })
    const reopened = await next
    await reopened.waitForLoadState('load')
    await until(async () => (await temporaryMovies()).length === 0)
    assert.deepEqual(await reopened.evaluate(() => window.desktop.adb.run('', 'recordings')), [])
  }
)

test('音频连接保持打开却停止发包，自动结束并标记部分录屏', async (t) => {
  const { cast, page, file, record } = await setup(t, 'stress')
  await record()
  await writeFile(file('stall'), '')
  await cast.getByText(/音频中断.*部分录屏/).waitFor({ timeout: 5500 })
  const clips = await page.evaluate(() => window.desktop.adb.run('', 'recordings'))
  assert.equal(clips.length, 1)
  assert.match(clips[0].warning, /音频中断/)
  await cast.getByTitle('开始无声录屏').waitFor({ timeout: 1200 })
})

test('同一硬件的第二个 ADB 地址不能再开独立或内嵌投屏', async (t) => {
  const { app, page, bytes } = await setup(t, 'same-hardware')
  const request = (action) =>
    page.evaluate(async (action) => {
      const info = await window.desktop.adb.run('', 'devices')
      const second = info.devices.find((d) => d.serial === 'second')
      return window.desktop.adb.run('second', action, String(second.sessionId))
    }, action)
  await request('openCast')
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2)
  await assert.rejects(request('openEmbedded'), /已在.*投屏/)
  assert.equal((await bytes('starts')).toString(), '1')
})

test('确认期间替换第二个 APK，即使文件大小相同也要中止整批安装', async (t) => {
  const { app, cast, profile, file, bytes } = await setup(t)
  await drop(profile, cast, ['first.apk', 'second.apk'])
  await until(() => app.evaluate(() => !!globalThis.accept))
  await writeFile(file('replacement'), 'swap')
  await rename(file('replacement'), file('second.apk'))
  await app.evaluate(() => globalThis.accept())
  await cast.getByText('正在处理 APK 安装…').waitFor({ state: 'hidden' })
  assert.equal((await bytes('installs')).length, 0)
  await cast.getByText(/文件已变化/).waitFor()
})

test('原生关闭独立投屏窗口会退出会话并恢复设备亮屏', async (t) => {
  const { app, cast, bytes, page } = await setup(t)
  await cast.getByTitle('熄屏投屏').click()
  await until(async () => (await bytes('control')).includes(Buffer.of(10, 0)))
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().endsWith('#cast'))
      .close()
  })
  await until(() => cast.isClosed())
  await until(async () => (await bytes('control')).includes(Buffer.of(10, 2)))
  assert.equal(page.isClosed(), false)
})

test('独立投屏运行时请求退出应用，进程正常结束', async (t) => {
  const { quit } = await setup(t)
  await quit()
})

test('迟到的首包触发视频重置，导出 MP4 没有大段无声开头', async (t) => {
  const { app, cast, bytes, file, enable } = await setup(t)
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
  }, file('saved.mp4'))
  await enable(cast, '录制设备声音')
  await cast.getByTitle('开始带声音录屏').waitFor()
  await writeFile(file('stall'), '')
  await delay(100)
  await cast.getByTitle('开始带声音录屏').click()
  await until(async () => (await bytes('control')).includes(17))
  await delay(1600)
  await rm(file('stall'))
  await cast.getByTitle('停止录屏').waitFor()
  await delay(500)
  await cast.getByTitle('停止录屏').click()
  await cast.getByText('带声音录屏已保存').waitFor()
  const input = new Input({ source: new BufferSource(await bytes('saved.mp4')), formats: [MP4] })
  t.after(() => input.dispose())
  const video = await input.getPrimaryVideoTrack()
  const audio = await input.getPrimaryAudioTrack()
  const gap = (await audio.getFirstTimestamp()) - (await video.getFirstTimestamp())
  assert.ok(Math.abs(gap) < 0.25, '音视频起点差 ' + gap + ' 秒')
  assert.equal((await bytes('control')).filter((b) => b === 17).length, 2)
})

test('安装 APK 时退出应用，清理整批临时副本并保留源文件', async (t) => {
  const { app, cast, page, profile, bytes, quit } = await setup(t, 'slow-install')
  await cast.close()
  await page.getByRole('tab', { name: '投屏', exact: true }).click()
  await page.getByTitle('投屏工具').waitFor({ timeout: 10000 })
  await page.waitForFunction(() => document.querySelector('[title="投屏工具"]:enabled'))
  await drop(profile, page, ['demo.apk', 'another.apk'])
  await until(() => app.evaluate(() => !!globalThis.accept))
  await app.evaluate(() => globalThis.accept())
  await until(async () => (await bytes('installs')).length > 0)
  const copy = JSON.parse(await readFile(join(profile, 'installs'), 'utf8')).at(-1)
  assert.equal(await readFile(copy, 'utf8'), 'mock')
  await quit()
  await assert.rejects(readdir(dirname(dirname(copy))), { code: 'ENOENT' })
  assert.equal((await bytes('demo.apk')).toString(), 'mock')
})

test('手机复制的内容不会立即回传，电脑复制其他文本后可以再次同步同样内容', async (t) => {
  const { cast, app, file, bytes, enable } = await setup(t)
  await enable(cast, '双向同步文本剪贴板')
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#cast'))
    win.isFocused = () => true
    win.emit('focus')
  })
  await writeFile(file('clipboard'), 'from-device')
  await cast.getByTitle('返回').click()
  await until(() => app.evaluate(() => globalThis.castText === 'from-device'))
  await delay(650)
  assert.ok(!(await bytes('control')).includes('from-device'))
  for (const text of ['another-copy', 'from-device']) {
    await app.evaluate((_, value) => {
      globalThis.castText = value
    }, text)
    await until(async () => (await bytes('control')).includes(text))
  }
})

test('最大化时旋转设备，还原窗口后应用新的横屏尺寸', async (t) => {
  const { cast, app, file } = await setup(t)
  const windowState = (action) =>
    app.evaluate(({ BrowserWindow }, action) => {
      const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#cast'))
      if (action === 'maximize') w.maximize()
      if (action === 'unmaximize') w.unmaximize()
      const [width, height] = w.getSize()
      return { max: w.isMaximized(), landscape: width > height }
    }, action)
  assert.equal((await windowState()).landscape, false)
  await windowState('maximize')
  await until(async () => (await windowState()).max)
  await writeFile(file('rotate'), '')
  await cast.getByTitle('返回').click()
  await cast.waitForFunction(() => document.querySelector('video').videoWidth === 320)
  await cast.getByText('320 × 160').waitFor()
  assert.equal((await windowState()).max, true)
  await windowState('unmaximize')
  await until(async () => {
    const state = await windowState()
    return !state.max && state.landscape
  })
})

test('重启只清理本配置目录下遗留的 APK 暂存目录', async (t) => {
  const { file, bytes } = await setup(t, null, async (file) => {
    await mkdir(file('cast-apk-staging/hitools-apk-Ab12cd/0'), { recursive: true })
    await writeFile(file('cast-apk-staging/hitools-apk-Ab12cd/0/old.apk'), 'old')
    await writeFile(file('cast-apk-staging/keep.txt'), 'keep')
    await mkdir(file('hitools-apk-Ab12cd'))
    await writeFile(file('hitools-apk-Ab12cd/keep.apk'), 'original')
    await symlink(file('hitools-apk-Ab12cd'), file('cast-apk-staging/hitools-apk-Qr34ef'))
  })
  await assert.rejects(readdir(file('cast-apk-staging/hitools-apk-Ab12cd')), { code: 'ENOENT' })
  assert.equal((await bytes('cast-apk-staging/keep.txt')).toString(), 'keep')
  assert.equal((await bytes('hitools-apk-Ab12cd/keep.apk')).toString(), 'original')
})

test('退出全屏时补上旋转，重复退出不会再次交换宽高', async (t) => {
  const { cast, app, file } = await setup(t)
  const state = (action) =>
    app.evaluate(({ BrowserWindow }, action) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#cast'))
      if (action === 'enter') {
        win.isFullScreen = () => true
        win.emit('enter-full-screen')
      }
      if (action === 'exit') {
        win.isFullScreen = () => false
        win.emit('leave-full-screen')
      }
      const [width, height] = win.getSize()
      return width > height
    }, action)
  assert.equal(await state('enter'), false)
  await writeFile(file('rotate'), '')
  await cast.getByTitle('返回').click()
  await cast.getByText('320 × 160').waitFor()
  assert.equal(await state(), false)
  await state('exit')
  await until(() => state())
  await state('exit')
  await delay(150)
  assert.equal(await state(), true)
})

test('录制期间取消退出应用时投屏保持录制，确认退出只需一次确认', async (t) => {
  const { app, page, cast, record, quit } = await setup(t)
  await record()
  await app.evaluate(({ dialog, app }) => {
    globalThis.prompts = 0
    dialog.showMessageBoxSync = () => (++globalThis.prompts === 2 ? 1 : 0)
    app.quit()
  })
  await delay(400)
  assert.equal(await app.evaluate(() => globalThis.prompts), 1)
  assert.equal(cast.isClosed(), false)
  await cast.getByTitle('停止录屏').waitFor()
  assert.deepEqual(await page.evaluate(() => window.desktop.adb.run('', 'recordings')), [])
  await quit()
})

test('连续投屏带负偏移停止录制，导出的音轨覆盖最后一帧', async (t) => {
  const { app, cast, bytes, file } = await setup(t, 'stress')
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
  }, file('saved.mp4'))
  const prev = (await bytes('starts')).length
  await cast.getByTitle('投屏设置').click()
  await cast.getByLabel('录制设备声音').check()
  const offset = cast.getByLabel('录屏声音偏移')
  await offset.press('Home')
  assert.equal(await offset.inputValue(), '-500')
  await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
  await until(async () => (await bytes('starts')).length > prev)
  await cast.getByTitle('开始带声音录屏').click()
  await cast.getByTitle('停止录屏').waitFor()
  await delay(700)
  await cast.getByTitle('停止录屏').click()
  await cast.getByText('带声音录屏已保存').waitFor()
  const input = new Input({ source: new BufferSource(await bytes('saved.mp4')), formats: [MP4] })
  t.after(() => input.dispose())
  const audio = await input.getPrimaryAudioTrack()
  const video = await input.getPrimaryVideoTrack()
  const gap = (await video.computeDuration()) - (await audio.computeDuration())
  assert.ok((await video.computeDuration()) > 0.9)
  assert.ok(Math.abs(gap) < 0.005, '音视频终点差 ' + gap + ' 秒')
})

async function silentExport(t, { cast, app, file, bytes, page }, title) {
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
  }, file('silent.mp4'))
  await cast.getByTitle(title, { exact: true }).click()
  await cast.getByTitle('停止录屏').waitFor({ timeout: 3200 })
  await delay(180)
  await cast.getByTitle('停止录屏').click()
  await cast.getByText(/无声录屏已保存/).waitFor()
  assert.equal((await bytes('separate-encoder')).length, 0)
  const input = new Input({ source: new BufferSource(await bytes('silent.mp4')), formats: [MP4] })
  t.after(() => input.dispose())
  const video = await input.getPrimaryVideoTrack()
  assert.equal(await video.getCodedWidth(), 160)
  assert.equal(await video.getCodedHeight(), 320)
  assert.ok((await video.computeDuration()) >= 0.15)
  assert.equal(await input.getPrimaryAudioTrack(), null)
  const [clip] = await page.evaluate(() => window.desktop.adb.run('', 'recordings'))
  assert.equal(clip.audio, false)
}

test('投屏复用现有视频流录制无声 MP4，无需手机第二编码器', async (t) => {
  const ctx = await setup(t)
  await silentExport(t, ctx, '开始录屏')
})

test('Android 10 自动禁用音频，保留无声录屏', async (t) => {
  const ctx = await setup(t, undefined, (file) => writeFile(file('sdk'), '29'))
  const { cast, bytes } = ctx
  await cast.getByTitle('投屏设置').click()
  assert.ok(await cast.getByLabel('播放设备声音').isDisabled())
  assert.ok(await cast.getByLabel('录制设备声音').isDisabled())
  assert.match(await cast.getByRole('dialog').innerText(), /Android 11/)
  assert.match((await bytes('cmd')).toString(), /audio=false/)
  await cast.getByRole('dialog').getByTitle('关闭').click()
  await silentExport(t, ctx, '开始录屏')
})

test('Android 11 解锁提示与录制选项同时可见', async (t) => {
  const { cast } = await setup(t, undefined, (file) => writeFile(file('sdk'), '30'))
  await cast.getByTitle('投屏设置').click()
  assert.ok(await cast.getByLabel('录制设备声音').isEnabled())
  assert.match(await cast.getByRole('dialog').innerText(), /解锁/)
})

test('没有音频通道时提示无声模式并在当前投屏直接录制', async (t) => {
  const ctx = await setup(t, 'no-audio')
  const { cast, enable, bytes } = ctx
  await enable(cast, '录制设备声音')
  const starts = await bytes('starts')
  await silentExport(t, ctx, '开始无声录屏')
  assert.deepEqual(await bytes('starts'), starts)
  assert.ok(await cast.evaluate(() => window.desktop.adb.castSettings().then((x) => x.recordAudio)))
})

test('设备拒绝控制权限仍保留投屏、截图和录屏', async (t) => {
  const ctx = await setup(t, 'denied')
  const { cast } = ctx
  await cast.getByTitle('返回', { exact: true }).click()
  await until(() => cast.getByTitle('返回', { exact: true }).isDisabled())
  assert.ok(await cast.getByTitle('输入文本').isDisabled())
  assert.ok(await cast.getByTitle('投屏设置').isEnabled())
  assert.ok(await cast.getByTitle('保存截图').isEnabled())
  await silentExport(t, ctx, '开始录屏')
})

test('编码失败逐级降低分辨率且不覆盖用户首选画质', async (t) => {
  const { cast, bytes } = await setup(t, 'encoder-fail')
  assert.match((await bytes('cmd')).toString(), /max_size=720 /)
  assert.equal(await cast.evaluate(() => window.desktop.adb.castSettings().then((x) => x.size)), 1280)
})

test('旧版 ADB 使用 exec-out 投屏时也可直接导出无声视频', async (t) => {
  const ctx = await setup(t)
  const second = await ctx.open('second')
  await silentExport(t, { ...ctx, cast: second }, '开始录屏')
})

test('旧设备保留已存声音偏好，连接时不打开音频通道', async (t) => {
  const ctx = await setup(t)
  await ctx.enable(ctx.cast, '录制设备声音')
  await ctx.cast.close()
  await writeFile(ctx.file('sdk'), '29')
  const reopened = await ctx.open('cast-test')
  assert.match((await ctx.bytes('cmd')).toString(), /audio=false/)
  assert.doesNotMatch((await ctx.bytes('cmd')).toString(), /audio_codec=/)
  await silentExport(t, { ...ctx, cast: reopened }, '开始无声录屏')
  assert.ok(await reopened.evaluate(() => window.desktop.adb.castSettings().then((x) => x.recordAudio)))
})

test('收到 AAC 配置但没有任何采样时提供无声降级', async (t) => {
  const ctx = await setup(t, 'stall')
  await ctx.enable(ctx.cast, '录制设备声音')
  await silentExport(t, ctx, '开始无声录屏')
})

async function reapply({ cast, bytes }) {
  const n = (await bytes('starts')).length
  await cast.getByTitle('投屏设置').click()
  await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
  await until(async () => (await bytes('starts')).length > n)
  await cast.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
}

test('兼容性：音频编码器导致服务退出时只降级一次，主动重试恢复声音', async (t) => {
  const ctx = await setup(t, 'audio-fatal')
  const { cast, bytes, file } = ctx
  await cast.getByTitle('投屏设置').click()
  await cast.getByLabel('录制设备声音').check()
  await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
  await cast.getByTitle('开始无声录屏').waitFor({ timeout: 5200 })
  await until(() => cast.getByTitle('开始无声录屏').isEnabled())
  const commands = (await bytes('attempts')).toString().trim().split('\n')
  assert.equal(commands.length, 3)
  assert.match(commands[1], /audio=true/)
  assert.match(commands[2], /audio=false/)
  assert.doesNotMatch(commands[2], /audio_codec=/)
  assert.ok(await cast.evaluate(() => window.desktop.adb.castSettings().then((x) => x.recordAudio)))
  await silentExport(t, ctx, '开始无声录屏')
  await rm(file('audio-fatal'))
  await reapply(ctx)
  await cast.getByTitle('开始带声音录屏').waitFor()
})

test('兼容性：录制中断后音频恢复，无需重连即可再次录音', async (t) => {
  const { cast, file, bytes, record } = await setup(t, 'stress')
  await record()
  const starts = await bytes('starts')
  await writeFile(file('stall'), '')
  await cast.getByTitle('开始无声录屏').waitFor()
  await rm(file('stall'))
  await cast.getByTitle('开始带声音录屏').click({ timeout: 2600 })
  await cast.getByTitle('停止录屏').click()
  await cast.getByText(/带声音录屏已保留/).waitFor()
  assert.deepEqual(await bytes('starts'), starts)
})

test('兼容性：音频采样就绪前禁止有声录屏，恢复时不改变已开始的无声录制', async (t) => {
  const { cast, enable, file, page } = await setup(t, 'stall')
  await enable(cast, '录制设备声音')
  const detecting = cast.getByTitle('正在检测设备声音')
  await detecting.waitFor({ timeout: 1800 })
  assert.ok(await detecting.isDisabled())
  await cast.getByTitle('开始无声录屏').click()
  await cast.getByTitle('停止录屏').waitFor()
  await rm(file('stall'))
  await delay(600)
  assert.equal(await cast.getByText('无声录制中').count(), 1)
  await cast.getByTitle('停止录屏').click()
  await cast.getByTitle('开始带声音录屏').waitFor()
  assert.equal(
    await page.evaluate(() => window.desktop.adb.run('', 'recordings').then((x) => x[0].audio)),
    false
  )
})

test('兼容性：仅播放时无采样也会超时，数据恢复后继续播放', async (t) => {
  const { cast, enable, file } = await setup(t, 'stall')
  await enable(cast, '播放设备声音')
  await cast.getByTitle('音频暂时中断').waitFor({ timeout: 6000 })
  await rm(file('stall'))
  await cast.getByTitle('音频播放中').waitFor({ timeout: 2600 })
})

test('兼容性：长异常堆栈仍逐级降低画质', async (t) => {
  const { bytes } = await setup(t, 'verbose-failure')
  const sizes = [...(await bytes('attempts')).toString().matchAll(/max_size=(\d+)/g)].map((x) => Number(x[1]))
  assert.deepEqual(sizes, [1280, 1080, 720])
})

test('兼容性：输入权限异常和剪贴板权限异常分别处理', async (t) => {
  const { cast, file } = await setup(t, 'clipboard-denied')
  const back = cast.getByTitle('返回', { exact: true })
  await back.click()
  await delay(180)
  assert.ok(await back.isEnabled())
  await writeFile(file('inject-denied'), '')
  await back.click()
  await until(() => back.isDisabled())
  assert.ok(await cast.getByTitle('保存截图').isEnabled())
})

test('兼容性：可主动进入仅查看模式，不开启剪贴板和输入控制', async (t) => {
  const ctx = await setup(t)
  const { cast, enable, bytes } = ctx
  await enable(cast, '双向同步文本剪贴板')
  await enable(cast, '仅查看模式')
  assert.ok(await cast.getByTitle('返回', { exact: true }).isDisabled())
  assert.match((await bytes('cmd')).toString(), /clipboard_autosync=false/)
  await silentExport(t, ctx, '开始录屏')
})

test('兼容性：切到仅查看时自动恢复由投屏关闭的屏幕', async (t) => {
  const { cast, bytes } = await setup(t, 'denied')
  await cast.getByTitle('熄屏投屏').click()
  await until(async () => (await bytes('control')).includes(Buffer.from([10, 0])))
  await cast.getByTitle('返回', { exact: true }).click()
  // The control socket and the renderer receive independent notifications.
  await until(async () => (await bytes('control')).includes(Buffer.from([10, 2])))
  await cast.getByText('仅查看', { exact: true }).waitFor()
  assert.ok(await cast.getByTitle('返回', { exact: true }).isDisabled())
})

test('兼容性：自动重连沿用临时画质，主动应用恢复首选', async (t) => {
  const ctx = await setup(t, 'encoder-fail')
  const { cast, bytes, file } = ctx
  await rm(file('encoder-fail'))
  const prev = (await bytes('starts')).length
  await writeFile(file('disconnect'), '')
  await cast.getByTitle('返回', { exact: true }).click()
  await until(async () => (await bytes('starts')).length > prev)
  await cast.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
  assert.match((await bytes('cmd')).toString(), /max_size=720 /)
  await reapply(ctx)
  assert.match((await bytes('cmd')).toString(), /max_size=1280 /)
})

for (const [marker, expected] of [
  ['hung-video', 1080],
  ['no-frame', 1280]
]) {
  test('重连恢复：首帧超时 ' + marker + ' 应使用 ' + expected + ' 档', async (t) => {
    const { cast, bytes, file } = await setup(t)
    await writeFile(file(marker), '')
    await cast.getByTitle('投屏设置').click()
    await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
    await cast.waitForFunction(() => !document.querySelector('video')?.videoWidth)
    await cast.waitForFunction(() => document.querySelector('video')?.videoWidth > 0, undefined, {
      timeout: 30000
    })
    assert.equal((await bytes('cmd')).toString().match(/max_size=(\d+)/)?.[1], String(expected))
    assert.equal((await bytes('starts')).length, 3)
  })
}

for (const marker of ['audio-crash', 'late-error'])
  test('重连恢复：' + marker + ' 退出后应仅以无声重试一次', async (t) => {
    const { cast, bytes } = await setup(t, marker)
    await cast.getByTitle('投屏设置').click()
    await cast.getByLabel('录制设备声音').check()
    await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
    await until(async () => (await bytes('starts')).length >= 3)
    assert.match((await bytes('cmd')).toString(), /audio=false/)
    await until(() => cast.getByTitle('开始无声录屏').isEnabled())
    assert.equal((await bytes('starts')).length, 3)
  })

async function interruptCast({ file, bytes, cast }, button) {
  const previous = (await bytes('starts')).length
  await writeFile(file('disconnect'), '')
  await button.click()
  await until(async () => (await bytes('starts')).length > previous)
  await cast.waitForFunction(() => document.querySelector('video')?.videoWidth > 0)
}

test('重连恢复：安卓 11 解锁后普通断开可重新采音', async (t) => {
  const ctx = await setup(t, 'locked-audio', (file) => writeFile(file('sdk'), '30'))
  await ctx.enable(ctx.cast, '录制设备声音')
  await ctx.cast.getByTitle('开始无声录屏').waitFor()
  await rm(ctx.file('locked-audio'))
  await interruptCast(ctx, ctx.cast.getByTitle('返回', { exact: true }))
  assert.match((await ctx.bytes('cmd')).toString(), /audio=true/)
  await ctx.cast.getByTitle('开始带声音录屏').waitFor()
})

test('重连恢复：多行权限堆栈触发仅查看并恢复亮屏', async (t) => {
  const { cast, bytes } = await setup(t, 'multiline-denied')
  await cast.getByTitle('熄屏投屏').click()
  const back = cast.getByTitle('返回', { exact: true })
  await back.click()
  await until(() => back.isDisabled())
  await until(async () => (await bytes('control')).includes(Buffer.from([10, 2])))
})

test('重连恢复：权限受限时自动重连保持仅查看，主动重试才恢复控制与剪贴板', async (t) => {
  const ctx = await setup(t, 'denied')
  const { cast, app, bytes, file, enable } = ctx
  await enable(cast, '双向同步文本剪贴板')
  const back = cast.getByTitle('返回', { exact: true })
  await back.click()
  await until(() => back.isDisabled())
  await rm(file('denied'))
  await interruptCast(ctx, cast.getByTitle('开始录屏', { exact: true }))
  const copy = async (text) => {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#cast'))
      win.isFocused = () => true
      win.emit('focus')
    })
    await delay(550)
    await app.evaluate((_, value) => {
      globalThis.castText = value
    }, text)
  }
  await copy('private-after-reconnect')
  await delay(950)
  assert.ok(!(await bytes('control')).includes('private-after-reconnect'))
  assert.ok(await back.isDisabled())
  assert.match((await bytes('cmd')).toString(), /clipboard_autosync=false/)
  await reapply(ctx)
  assert.ok(await back.isEnabled())
  assert.match((await bytes('cmd')).toString(), /clipboard_autosync=true/)
  await copy('explicit-resume')
  await until(async () => (await bytes('control')).includes('explicit-resume'))
})

test('重连恢复：短时出帧后再次断开应延长重连间隔', async (t) => {
  const ctx = await setup(t)
  const back = ctx.cast.getByTitle('返回', { exact: true })
  await interruptCast(ctx, back)
  await writeFile(ctx.file('disconnect'), '')
  await back.click()
  await ctx.cast.getByText(/秒后重连/).waitFor()
  assert.match(await ctx.cast.locator('.cast-status').innerText(), /第 2 次/)
})

test('故障处理：旧版 ADB 启动命令后建连超时，暂停而不重复推送', async (t) => {
  const { app, page, bytes } = await setup(t, 'blocked-legacy')
  await page.getByLabel('选择设备').selectOption('second')
  const win = app.waitForEvent('window')
  await page.getByRole('button', { name: '实时投屏' }).click()
  const second = await win
  await second.getByRole('alert').waitFor({ timeout: 24000 })
  assert.equal(await second.getByText('恢复自动重连').count(), 1)
  await delay(2500)
  assert.equal((await bytes('starts')).toString(), '12')
})

test('故障处理：视频先断开时立即恢复亮屏并停止控制和剪贴板', async (t) => {
  const { app, cast, bytes, enable, file } = await setup(t)
  await enable(cast, '双向同步文本剪贴板')
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#cast'))
    win.isFocused = () => true
    win.emit('focus')
  })
  await cast.getByTitle('熄屏投屏').click()
  await until(async () => (await bytes('control')).includes(Buffer.from([10, 0])))
  await delay(550)
  await writeFile(file('video-only-close'), '')
  const back = cast.getByTitle('返回', { exact: true })
  await back.click()
  await until(async () => (await bytes('closed-video')).length > 0)
  await delay(120)
  const pos = (await bytes('control')).length
  await app.evaluate(() => {
    globalThis.castText = 'private-after-fin'
  })
  await cast.locator('video').dispatchEvent('keydown', { code: 'KeyA' })
  const disabled = await back.isDisabled()
  await delay(520)
  const data = await bytes('control')
  assert.ok(!data.includes('private-after-fin'))
  assert.ok(!data.subarray(pos).includes(Buffer.from([0, 0, 0, 0, 0, 29])))
  assert.ok(disabled)
  await until(async () => (await bytes('control')).includes(Buffer.from([10, 2])))
})

for (const [mode, label] of [
  ['slow', '音频编码器创建失败后延迟退出'],
  ['size', '音频缓冲区尺寸异常']
]) {
  test('故障处理：' + label + ' 应关闭音频且不降低画质', async (t) => {
    const { cast, bytes } = await setup(t, null, (f) => writeFile(f('fail-audio-init'), mode))
    await cast.getByTitle('投屏设置').click()
    await cast.getByLabel('录制设备声音').check()
    await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
    await cast.getByTitle('开始无声录屏').waitFor({ timeout: 9000 })
    await until(async () => (await bytes('starts')).length >= 3)
    const attempts = [
      ...(await bytes('attempts')).toString().matchAll(/audio=(true|false).*?max_size=(\d+)/g)
    ]
    assert.deepEqual(
      attempts.map((m) => m.slice(1)),
      [
        ['false', '1280'],
        ['true', '1280'],
        ['false', '1280']
      ]
    )
    await until(() => cast.getByTitle('开始无声录屏').isEnabled())
  })
}

test('故障处理：非致命音频输出异常后断开，重连保留有声设置', async (t) => {
  const ctx = await setup(t, 'output-error')
  await ctx.enable(ctx.cast, '录制设备声音')
  await ctx.cast.getByTitle('开始带声音录屏').waitFor()
  await interruptCast(ctx, ctx.cast.getByTitle('返回', { exact: true }))
  assert.match((await ctx.bytes('cmd')).toString(), /audio=true/)
  await ctx.cast.getByTitle('开始带声音录屏').waitFor()
})

test('故障处理：跨分包长权限堆栈切换仅查看', async (t) => {
  const { cast } = await setup(t, 'multiline-denied', (f) => writeFile(f('long-stack'), ''))
  const back = cast.getByTitle('返回', { exact: true })
  await back.click()
  await until(() => back.isDisabled())
  assert.equal(await cast.getByText('仅查看', { exact: true }).count(), 1)
})

for (const phase of ['connection', 'firstFrame']) {
  test('启动保护：音频创建失败且服务卡在 ' + phase + ' 超时后只无声重试一次', async (t) => {
    const { cast, bytes } = await setup(t, null, (f) => writeFile(f('fail-audio-init'), phase))
    await cast.getByTitle('投屏设置').click()
    await cast.getByLabel('录制设备声音').check()
    await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
    await cast.waitForFunction(() => !document.querySelector('video')?.videoWidth)
    await cast.waitForFunction(() => document.querySelector('video')?.videoWidth > 0, undefined, {
      timeout: 28000
    })
    await until(() => cast.getByTitle('开始无声录屏').isEnabled())
    const attempts = [
      ...(await bytes('attempts')).toString().matchAll(/audio=(true|false).*?max_size=(\d+)/g)
    ]
    assert.deepEqual(
      attempts.map((m) => m.slice(1)),
      [
        ['false', '1280'],
        ['true', '1280'],
        ['false', '1280']
      ]
    )
  })
}

test('启动保护：旧设备推送、建连、首帧各自计时，慢启动不误暂停', async (t) => {
  const { app, page, bytes } = await setup(t, 'slow-legacy')
  await page.getByLabel('选择设备').selectOption('second')
  const next = app.waitForEvent('window')
  await page.getByRole('button', { name: '实时投屏' }).click()
  const win = await next
  await win.waitForFunction(
    () => document.querySelector('video')?.videoWidth > 0 || !!document.querySelector('[role="alert"]'),
    undefined,
    { timeout: 43000 }
  )
  assert.equal(await win.getByRole('alert').count(), 0)
  assert.equal((await bytes('starts')).toString(), '12')
  assert.ok(await win.getByTitle('返回', { exact: true }).isEnabled())
})

test('启动保护：首帧前只允许手动唤醒，出画后才启用控制和剪贴板', async (t) => {
  const { app, cast, file, bytes } = await setup(t)
  await writeFile(file('wake-frame'), '')
  await cast.getByTitle('投屏设置').click()
  await cast.getByLabel('双向同步文本剪贴板').check()
  await cast.getByRole('button', { name: '应用并重连', exact: true }).click()
  await cast.getByText('正在等待画面，请确认设备已亮屏').waitFor()
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#cast'))
    win.isFocused = () => true
    win.emit('focus')
  })
  await delay(550)
  const video = cast.locator('video')
  await video.dispatchEvent('keydown', { code: 'KeyA' })
  await video.dispatchEvent('keyup', { code: 'KeyA' })
  await app.evaluate(() => {
    globalThis.castText = 'before-picture'
  })
  await delay(600)
  assert.equal((await bytes('control')).length, 0)
  const back = cast.getByTitle('返回', { exact: true })
  assert.ok(await back.isDisabled())
  assert.ok(await cast.getByTitle('熄屏投屏').isDisabled())
  assert.equal(await cast.getByLabel('文本剪贴板同步已开启').count(), 0)
  await cast.getByTitle('唤醒设备').click()
  await until(() => back.isEnabled())
  assert.equal(
    (await bytes('control')).toString('hex'),
    '0000000000e000000000000000000001000000e00000000000000000'
  )
  await back.click()
  await until(async () => (await bytes('control')).includes(Buffer.from([0, 0, 0, 0, 0, 4])))
  await delay(550)
  await app.evaluate(() => {
    globalThis.castText = 'after-picture'
  })
  await until(async () => (await bytes('control')).includes('after-picture'))
  assert.ok(!(await bytes('control')).includes('before-picture'))
})
