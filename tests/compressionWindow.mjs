import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm, readFile, writeFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import sharp from 'sharp'

const profile = await mkdtemp(join(tmpdir(), 'hitools-compress-test-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
const png = join(profile, '图标.png'),
  jpg = resolve('tests/fixtures/exif.jpg'),
  bad = join(profile, 'broken.png'),
  webp = join(profile, 'photo.webp')
const bytes = await sharp('src/renderer/src/assets/hitools.png').png({ compressionLevel: 0 }).toBuffer()
await writeFile(png, bytes)
await writeFile(bad, 'broken')
await sharp(png).withMetadata().webp({ lossless: true }).toFile(webp)
let app
try {
  app = await electron.launch({ executablePath, args, timeout: 20000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const area = page.locator('.compress-page:visible')
  const button = (name) => area.getByRole('button', { name, exact: true })
  const select = (paths) =>
    app.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: files[0] })
    }, paths)
  const supply = (method) =>
    area.evaluate(
      (target, { method, encoded }) => {
        const data = new DataTransfer()
        data.items.add(
          new File([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], 'pasted.png', {
            type: 'image/png'
          })
        )
        if (method === 'drop')
          target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true }))
        else document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
      },
      { method, encoded: bytes.toString('base64') }
    )
  const shot = async (name) => {
    if (process.env.HITOOLS_SHOTS)
      await page.screenshot({ path: join(process.env.HITOOLS_SHOTS, name + '.png'), scale: 'css' })
  }
  const complete = async (count) =>
    page.waitForFunction(
      (n) =>
        document.querySelectorAll('.compress-list [data-status]').length === n &&
        !document.querySelector(
          '.compress-list [data-status="waiting"],.compress-list [data-status="running"]'
        ),
      count,
      { timeout: 60000 }
    )
  await page.locator('#search').fill('图片压缩')
  await page.locator('#search').press('Enter')
  await area.waitFor()
  await shot('empty')
  const rotated = join(profile, 'oriented.png')
  await sharp(
    Buffer.from(
      '<svg width="1600" height="800" xmlns="http://www.w3.org/2000/svg"><rect width="800" height="800" fill="red"/><rect x="800" width="800" height="800" fill="blue"/></svg>'
    )
  )
    .withMetadata({ orientation: 6 })
    .png({ compressionLevel: 0 })
    .toFile(rotated)
  await select([rotated])
  await button('添加图片').click()
  await complete(1)
  await area.locator('canvas[width]').nth(1).waitFor()
  for (const name of ['压缩后', '原图']) {
    const preview = area.getByRole('img', { name, exact: true })
    const rgb = await sharp(await preview.screenshot())
      .resize(2, 2, { fit: 'fill', kernel: 'nearest' })
      .removeAlpha()
      .raw()
      .toBuffer()
    assert.ok(
      rgb[0] > 200 && rgb[3] > 200 && rgb[8] > 200 && rgb[11] > 200,
      name + '应为上红下蓝 ' + rgb.toString('hex')
    )
  }
  await button('清空').click()
  await complete(0)
  // Clear before File.arrayBuffer() or the staging write has completed.
  await page.evaluate(async () => {
    const api = window.desktop.compression
    const pending = api.add(new File([new Uint8Array(2 * 1024 * 1024)], 'late.png'))
    await api.action('clear')
    await pending
  })
  await page.waitForTimeout(150)
  assert.equal(await area.locator('[data-status]').count(), 0, 'late import after clear')
  await select([png, bad, jpg, webp, png])
  await button('添加图片').click()
  await complete(5)
  assert.equal(await area.locator('[data-status=ready]').count(), 4, await area.innerText())
  assert.equal(await area.locator('[data-status=failed]').count(), 1)
  await area.locator('canvas').nth(1).waitFor()
  await button('100%').click()
  await button('适应窗口').click()
  await page.waitForFunction(
    () => document.querySelectorAll('.compress-preview canvas[width="512"]').length === 2
  )
  await shot('loaded')
  await select([join(profile, 'does-not-exist')])
  await button('导出全部').click()
  await button('重试导出').waitFor()
  await select([profile])
  await button('重试导出').click()
  await area.getByText(/已导出 4/).waitFor()
  const saved = join(profile, '图标-compressed.png')
  assert.deepEqual(await readFile(saved), await readFile(join(profile, '图标-compressed (1).png')))
  assert.deepEqual(await sharp(saved).raw().toBuffer(), await sharp(bytes).raw().toBuffer())
  await select([png])
  await button('另存当前').click()
  await area.getByText(/已保存.*图标 \(1\)/).waitFor()
  assert.deepEqual(await readFile(png), bytes)
  await area.getByLabel('PNG 模式').selectOption('palette')
  await complete(5)
  await area.getByText('PNG 减色压缩', { exact: true }).waitFor()
  await area.getByLabel('PNG 模式').selectOption('lossless')
  await area.getByText('PNG 无损优化', { exact: true }).waitFor()
  await complete(5)
  await writeFile(bad, bytes)
  await button('重试').click()
  await area.locator('[data-status=ready]').nth(4).waitFor()
  await complete(5)
  assert.equal(await area.locator('[data-status=ready]').count(), 5)
  await button('清空').click()
  await area.locator('.compress-drop').waitFor()
  await supply('paste')
  await supply('drop')
  await complete(2)
  assert.equal(await area.locator('[data-status=ready]').count(), 2)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 620))
  if (await page.getByTitle('切换到深色').isVisible()) await page.getByTitle('切换到深色').click()
  await shot('small')
  assert.ok(await area.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await button('清空').click()
  await area.locator('.compress-drop').waitFor()
  const batch = Array.from({ length: 50 }, (_, i) => [png, jpg, webp][i % 3])
  await select(batch)
  await button('添加图片').click()
  await button('取消任务').click()
  await area.locator('[data-status=cancelled]').first().waitFor()
  await button('清空').click()
  await area.locator('.compress-drop').waitFor()
  const start = Date.now()
  let peak = 0
  const sampleMemory = async () =>
    app.evaluate(({ app }) => app.getAppMetrics().reduce((sum, p) => sum + p.memory.workingSetSize, 0))
  const memory = setInterval(
    () =>
      sampleMemory()
        .then((kib) => {
          peak = Math.max(peak, kib)
        })
        .catch(() => {}),
    250
  )
  memory.unref()
  await button('添加图片').click()
  await complete(50)
  assert.equal(await area.locator('[data-status=ready]').count(), 50)
  clearInterval(memory)
  console.log(
    '50 mixed images:',
    Date.now() - start,
    'ms, sampled app working set sum peak',
    Math.round(peak / 1024),
    'MiB'
  )
  await button('清空').click()
  await area.locator('.compress-drop').waitFor()
  await page.waitForTimeout(300)
  assert.equal((await readdir(join(profile, 'compression-cache'))).length, 0)
  await select([png])
  await button('添加图片').click()
  await complete(1)
  await area.getByLabel('PNG 模式').selectOption('palette')
  await area.getByText('PNG 减色压缩', { exact: true }).waitFor()
  await page.reload()
  await page.getByRole('navigation').getByRole('button', { name: '图片压缩' }).click()
  await button('添加图片').click()
  await complete(1)
  assert.equal(await area.getByLabel('PNG 模式').inputValue(), 'lossless')
  assert.equal(await area.locator('.compress-tools small').innerText(), 'PNG 无损优化')
  const exported = join(profile, 'after-reload.png')
  await select([exported])
  await button('另存当前').click()
  await area.getByText(/已保存.*after-reload/).waitFor()
  assert.ok((await sharp(exported).raw().toBuffer()).equals(await sharp(bytes).raw().toBuffer()))
  assert.deepEqual(errors, [])
  console.log('PASS PNG, JPEG, WebP, mixed queue, save, retry, clear, paste, drop, cancel and 50 images')
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
