import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
if (!real) await writeFile(join(profile, 'stress'), '')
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
  await page.evaluate(() => {
    // Keep this test read-only even when another app loses focus during a real-device run.
    for (const type of ['keydown', 'keyup', 'pointerdown', 'wheel'])
      window.addEventListener(
        type,
        (e) => {
          if (e.target instanceof HTMLVideoElement) {
            e.preventDefault()
            e.stopImmediatePropagation()
          }
        },
        { capture: true, passive: false }
      )
  })

  await page.getByRole('navigation').getByRole('button', { name: 'ADB 管理' }).click()
  await page.getByLabel('选择设备').selectOption(serial, { timeout: 10000 })
  const seconds = Number(process.env.CAST_SECONDS ?? 120)
  const cycles = real ? 1 : Number(process.env.CAST_CYCLES ?? 10)
  assert.ok(Number.isInteger(seconds) && seconds >= 0 && Number.isInteger(cycles) && cycles >= 1)
  const metrics = async () =>
    app.evaluate(({ app, BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      const processes = app.getAppMetrics()
      const mb = (pid) => Math.round(processes.find((p) => p.pid === pid).memory.workingSetSize / 1024)
      return {
        mainMiB: mb(process.pid),
        rendererMiB: mb(wc.getOSProcessId()),
        ports: wc.ipc.eventNames().filter((n) => String(n).startsWith('cast:')).length
      }
    })
  const initial = await metrics()
  const status = () =>
    page.evaluate(() => {
      const video = document.querySelector('.cast-view video')
      return {
        frames: video?.getVideoPlaybackQuality().totalVideoFrames,
        alive: video?.srcObject?.active,
        heapMiB: Math.round(performance.memory.usedJSHeapSize / 1048576)
      }
    })
  for (let i = 1; i <= cycles; i++) {
    const now = Date.now()
    await page.getByRole('tab', { name: '投屏', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.cast-view video')?.videoWidth > 0, null, {
      timeout: 25000
    })
    await page.waitForFunction(() => document.querySelector('[title="投屏工具"]:enabled'), null, {
      timeout: 4000
    })
    console.log('cycle', i, 'readyMs', Date.now() - now, await metrics())
    const track = await page.evaluateHandle(
      () => document.querySelector('.cast-view video').srcObject.getVideoTracks()[0]
    )
    if (i === cycles && seconds > 0) {
      const begin = Date.now()
      let last = await status()
      while (Date.now() - begin < seconds * 1000) {
        await delay(Math.min(15000, seconds * 1000 - (Date.now() - begin)))
        const data = await status()
        console.log('seconds', Math.round((Date.now() - begin) / 1000), data, await metrics())
        assert.ok(data.alive, '视频轨道已断开')
        if (!real) assert.ok(data.frames > last.frames, '模拟视频流停止刷新')
        assert.equal(await track.evaluate((t) => t.readyState), 'live', '投屏中途发生了重连')
        last = data
      }
    }
    await page.getByRole('tab', { name: '概览', exact: true }).click()
    await delay(250)
    assert.equal(await track.evaluate((t) => t.readyState), 'ended')
    await track.dispose()
    assert.equal((await metrics()).ports, initial.ports, '切走后残留投屏 IPC 监听器')
  }
  console.log('closed', await metrics())
  assert.deepEqual(errors, [])
} finally {
  await app.close()
  await rm(profile, { recursive: true, force: true })
}
