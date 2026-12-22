import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const profile = await mkdtemp(join(tmpdir(), 'hitools-exif-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
let app
try {
  app = await electron.launch({ executablePath, args, timeout: 15000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await app.evaluate(({ clipboard, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].isFocused = () => true
    clipboard.writeText = (value) => {
      globalThis.exifText = value
    }
  })
  const area = page.locator('.exif-page:visible')
  const show = (text) => area.getByText(text, { exact: true }).first().waitFor()
  const button = (name) => area.getByRole('button', { name, exact: true })
  const selectFile = (path) =>
    app.evaluate(
      ({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: !file, filePaths: file ? [file] : [] })
      },
      path && resolve(path)
    )
  const shot = async (name) => {
    if (process.env.HITOOLS_SHOTS) {
      await page.waitForTimeout(200)
      await page.screenshot({ path: join(process.env.HITOOLS_SHOTS, name + '.png'), scale: 'css' })
    }
  }
  const menu = (name) =>
    app.evaluate(({ Menu }, name) => {
      const items = Menu.getApplicationMenu().items.flatMap((item) => item.submenu?.items ?? [])
      items.find((item) => item.label === name).click()
    }, name)
  const supply = async (method, path) =>
    area.evaluate(
      (target, { method, bytes }) => {
        const data = new DataTransfer()
        data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], '照片.jpg'))
        if (method === 'drop')
          target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true }))
        else document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
      },
      { method, bytes: await readFile(path, 'base64') }
    )

  await page.locator('#search').fill('照片信息')
  await page.locator('#search').press('Enter')
  await button('选择图片').waitFor()
  await shot('exif-empty')
  const fixture = 'tests/fixtures/exif.jpg'
  await selectFile(fixture)
  await button('选择图片').click()
  await show('Test Camera')
  await show('2025-08-09 16:23:45 +08:00')
  await show('1/125 s')
  await show('-70.258333')
  await area.locator('canvas:visible').waitFor()
  await shot('exif')
  await button('复制摘要').click()
  await button('已复制').waitFor()
  assert.match(await app.evaluate(() => globalThis.exifText), /设备型号：Test Camera/)
  await button('复制坐标').click()
  await page.waitForFunction(() => document.querySelector('.exif-details button')?.textContent === '已复制')
  assert.equal(await app.evaluate(() => globalThis.exifText), '-33.500000, -70.258333')
  await area.locator('summary').click()
  await show('DateTimeOriginal')
  await page.getByRole('navigation').getByTitle('时间戳转换').click()
  await menu('图片 EXIF 查看')
  await show('Test Camera')
  await menu('清空')
  await button('选择图片').waitFor()
  const invalid = join(profile, 'bad.jpg')
  await writeFile(invalid, 'bad')
  await selectFile(invalid)
  await menu('打开文件…')
  await area.getByRole('alert').waitFor()
  await truncate(invalid, 64 * 1024 * 1024 + 1)
  await menu('打开文件…')
  await area.getByText(/图片过大/).waitFor()
  await supply('paste', 'src/renderer/src/assets/hitools.png')
  await show('未找到 EXIF 信息')
  await show('512 × 512')
  assert.equal(await area.getByText('Test Camera').count(), 0)
  await shot('exif-no-data')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 620))
  if (await page.getByTitle('切换到深色').isVisible()) await page.getByTitle('切换到深色').click()
  await supply('drop', fixture)
  await show('Test Camera')
  await shot('exif-dark')
  assert.ok(await area.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await button('清空').click()
  await button('选择图片').waitFor()
  assert.equal(await area.locator('canvas').evaluate((el) => el.width), 0)
  await selectFile(fixture)
  await menu('打开文件…')
  await show('Test Camera')
  const { default: sharp } = await import('sharp')
  for (const lossless of [false, true]) {
    const webp = join(profile, 'sample-' + lossless + '.webp')
    await sharp({ create: { width: 3000, height: 2000, channels: 3, background: 'red' } })
      .webp({ lossless })
      .toFile(webp)
    await selectFile(webp)
    await menu('打开文件…')
    await show('sample-' + lossless + '.webp')
    await show('3000 × 2000')
    assert.equal(await area.locator('canvas').evaluate((el) => el.width), 1280)
  }
  const pattern = Buffer.from(
    '<svg width="2400" height="1200" xmlns="http://www.w3.org/2000/svg"><rect width="1200" height="1200" fill="red"/><rect x="1200" width="1200" height="1200" fill="blue"/></svg>'
  )
  const results = []
  for (const format of ['jpeg', 'webp', 'png', 'avif'])
    for (const orientation of [6, 8]) {
      const name = 'rotated-' + orientation + '.' + format
      const rotated = join(profile, name)
      await sharp(pattern).withMetadata({ orientation }).toFormat(format).toFile(rotated)
      await selectFile(rotated)
      await menu('打开文件…')
      await show(name)
      const canvas = area.locator('canvas')
      assert.deepEqual(await canvas.evaluate((c) => [c.width, c.height]), [640, 1280], name)
      const rgb = await sharp(await canvas.screenshot())
        .resize(2, 2, { fit: 'fill', kernel: 'nearest' })
        .removeAlpha()
        .raw()
        .toBuffer()
      const colors = [0, 3, 6, 9].map((i) => (rgb[i] > 200 ? 'R' : rgb[i + 2] > 200 ? 'B' : '?')).join('')
      if (colors !== (orientation === 6 ? 'RRBB' : 'BBRR')) results.push([name, colors])
    }
  assert.deepEqual(results, [])
  assert.deepEqual(errors, [])
  console.log('PASS EXIF file picker, summary, coordinates, menu, clear, error recovery, paste and drop')
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
