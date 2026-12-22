import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeQr } from './qrDecode.mjs'

const profile = await mkdtemp(join(tmpdir(), 'hitools-qr-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
let app
try {
  app = await electron.launch({ executablePath, args, timeout: 15000 })
  const page = await app.firstWindow()
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const area = page.locator('.qr-page:visible')
  const button = (name) => area.getByRole('button', { name, exact: true })
  const side = (name) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  const input = area.getByLabel('文本或网址')
  const save = button('保存 PNG'),
    copy = button('复制图片')
  const size = area.getByLabel('图片尺寸'),
    level = area.getByLabel('纠错等级')
  const runMenu = (label) =>
    app.evaluate(({ Menu }, label) => {
      const items = Menu.getApplicationMenu().items.flatMap((item) => item.submenu?.items ?? [])
      items.find((item) => item.label === label).click()
    }, label)
  const shot = async (name) => {
    if (process.env.HITOOLS_SHOTS)
      await page.screenshot({ path: join(process.env.HITOOLS_SHOTS, name + '.png'), scale: 'css' })
  }
  const verify = async (png, expectedSize, text, level) => {
    const { width, height, bytes } = await app.evaluate(({ nativeImage }, png) => {
      const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64'))
      return { ...image.getSize(), bytes: image.toBitmap().toString('base64') }
    }, png)
    assert.equal(width, expectedSize)
    assert.equal(height, expectedSize)
    const bitmap = Buffer.from(bytes, 'base64')
    const pixels = new Uint8ClampedArray(width * height)
    for (let i = 0; i < pixels.length; i++) {
      const channel = bitmap[i * 4]
      if (
        (channel !== 0 && channel !== 255) ||
        channel !== bitmap[i * 4 + 1] ||
        channel !== bitmap[i * 4 + 2] ||
        bitmap[i * 4 + 3] !== 255
      )
        assert.fail('expected opaque black or white pixels')
      pixels[i] = channel
    }
    assert.deepEqual(decodeQr(pixels, width), { text, level })
  }
  await side('二维码生成')
  await area.getByText('输入文本或网址后自动生成').waitFor()
  assert.equal(await size.inputValue(), '512')
  assert.equal(await level.inputValue(), 'M')
  assert.ok((await copy.isDisabled()) && (await save.isDisabled()))
  // Capture the real ClipboardItem without modifying the system clipboard.
  await app.evaluate(({ clipboard, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].isFocused = () => true
    clipboard.readText = () => '  粘贴内容\n'
    clipboard.write = async ([item]) => {
      const file = await item.getType('image/png')
      globalThis.qrCopy = Buffer.from(await file.arrayBuffer()).toString('base64')
    }
  })
  await input.fill('待替换')
  await button('粘贴').click()
  await page.waitForFunction(() => document.querySelector('.qr-page textarea').value === '  粘贴内容\n')
  const text = '  https://example.org/?q=你好&n=1\nHiTools 🌿  '
  await input.fill(text)
  await area.getByText(Buffer.byteLength(text) + ' 字节').waitFor()
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.qr-preview canvas')
    return canvas && canvas.width === canvas.height && canvas.width >= 185
  })
  await shot('qr')
  await copy.click()
  await area.getByText('图片已复制').waitFor()
  await verify(await app.evaluate(() => globalThis.qrCopy), 512, text, 'M')
  await level.selectOption('H')
  assert.ok((await copy.isDisabled()) && (await save.isDisabled()))
  await size.selectOption('256')
  await copy.click()
  await area.getByText('图片已复制').waitFor()
  await verify(await app.evaluate(() => globalThis.qrCopy), 256, text, 'H')
  await input.fill('中'.repeat(600))
  await area.getByText(/降低纠错等级/).waitFor()
  assert.ok((await copy.isDisabled()) && (await save.isDisabled()))
  await level.selectOption('L')
  await area.locator('canvas').waitFor()
  await input.fill('1'.repeat(7090))
  await area.getByText('内容过长，请缩短文本').waitFor()
  assert.equal(await area.locator('canvas').count(), 0)
  assert.equal((await input.inputValue()).length, 7090)
  await input.fill('old input')
  const latest = '  测试最新内容 🌿  \n'
  await input.fill(latest)
  await size.selectOption('1024')
  await area.locator('canvas').waitFor()
  await side('代码格式化')
  await page.locator('.code-page:visible').waitFor()
  await runMenu('二维码生成')
  assert.equal(await input.inputValue(), latest)
  const file = join(profile, '二维码')
  await writeFile(file + '.png', 'keep')
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    dialog.showMessageBox = async () => ({ response: 1 })
  }, file)
  await save.click()
  await area.locator('button.primary:enabled').waitFor()
  assert.equal(await readFile(file + '.png', 'utf8'), 'keep')
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0 })
  })
  await runMenu('保存文件…')
  await area.getByText('PNG 已保存').waitFor()
  await verify(await readFile(file + '.png', 'base64'), 1024, latest, 'L')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 620))
  if (await page.getByTitle('切换到深色').isVisible()) await page.getByTitle('切换到深色').click()
  await page.waitForFunction(() => document.querySelector('.qr-preview canvas')?.offsetWidth < 320)
  await shot('qr-dark')
  assert.ok(await area.locator('.flat-toolbar').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await runMenu('清空')
  await area.getByText('0 字节').waitFor()
  assert.equal(await input.inputValue(), '')
  assert.ok((await copy.isDisabled()) && (await save.isDisabled()))
  assert.deepEqual(errors, [])
  console.log(
    'PASS QR preview, PNG clipboard payload, capacity, workspace retention, save, overwrite and clear'
  )
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
