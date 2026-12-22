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
  await side('二维码工具')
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
  await size.fill('256')
  await copy.click()
  await area.getByText('图片已复制').waitFor()
  await verify(await app.evaluate(() => globalThis.qrCopy), 256, text, 'H')
  await input.fill('中'.repeat(600))
  await area.getByText(/降低纠错等级/).waitFor()
  assert.ok((await copy.isDisabled()) && (await save.isDisabled()))
  await level.selectOption('L')
  await area.locator('.qr-preview canvas').waitFor()
  await input.fill('1'.repeat(7090))
  await area.getByText('内容过长，请缩短文本').waitFor()
  assert.equal(await area.locator('.qr-preview canvas').count(), 0)
  assert.equal((await input.inputValue()).length, 7090)
  await input.fill('old input')
  const latest = '  测试最新内容 🌿  \n'
  await input.fill(latest)
  await size.fill('1024')
  await area.locator('.qr-preview canvas').waitFor()
  await side('代码格式化')
  await page.locator('.code-page:visible').waitFor()
  await runMenu('二维码工具')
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
  await size.fill('328')
  await area.getByLabel('保留白边').uncheck()
  await area.getByLabel('前景色').fill('#ffffff')
  assert.ok((await save.isDisabled()) && (await copy.isDisabled()))
  await area.getByLabel('前景色').fill('#143862')
  await area.getByLabel('背景色').fill('#fafafa')
  await area.getByLabel('导出格式').selectOption('SVG')
  await button('保存 SVG').click()
  await area.getByText('SVG 已保存').waitFor()
  const svg = await readFile(file + '.svg', 'utf8')
  assert.match(svg, /width="328"/)
  assert.match(svg, /#143862/)
  assert.match(svg, /#fafafa/)
  assert.ok(!svg.includes('测试最新内容'))
  // Rasterize the actual SVG into a rotated, off-center QR inside a rectangular photo.
  const { jpeg, blank } = await page.evaluate(async (svg) => {
    const image = new Image()
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 2700
    canvas.height = 1800
    const ctx = canvas.getContext('2d')
    ctx.scale(3, 3)
    ctx.fillStyle = '#fafafa'
    ctx.fillRect(0, 0, 900, 600)
    const blank = canvas.toDataURL('image/webp').split(',')[1]
    ctx.translate(250, 120)
    ctx.rotate(0.16)
    ctx.drawImage(image, 0, 0)
    return { jpeg: canvas.toDataURL('image/jpeg', 0.85).split(',')[1], blank }
  }, svg)
  await shot('qr-svg')
  await button('复制图片').click()
  await area.getByText('图片已复制').waitFor()
  const png = await app.evaluate(() => globalThis.qrCopy)
  const decode = area.getByRole('tab', { name: '解码二维码' })
  await decode.click()
  const result = area.getByLabel('解析结果')
  const upload = area.locator('input[type=file]')
  // A header is enough to reject this before decoding any pixels.
  const oversized = (await readFile(file + '.png')).subarray(0, 33)
  oversized.writeUInt32BE(9000, 16)
  oversized.writeUInt32BE(8000, 20)
  await upload.setInputFiles({ name: 'large.png', mimeType: 'image/png', buffer: oversized })
  await area.getByRole('alert').waitFor()
  assert.match(await area.getByRole('alert').innerText(), /6400 万像素/)
  await app.evaluate(({ dialog }) => {
    globalThis.unexpectedOpens = 0
    dialog.showOpenDialog = async () => {
      globalThis.unexpectedOpens++
      return { canceled: true, filePaths: [] }
    }
  })
  for (const name of ['解码二维码', '生成二维码']) {
    await area.getByRole('tab', { name }).click()
    const chooser = page.waitForEvent('filechooser')
    await runMenu('打开文件…')
    await (await chooser).setFiles([])
    await area.getByRole('tab', { name: '解码二维码', selected: true }).waitFor()
    assert.equal(await app.evaluate(() => globalThis.unexpectedOpens), 0)
  }
  await upload.setInputFiles(file + '.png')
  await area.getByText('解析成功').waitFor()
  assert.equal(await result.inputValue(), latest)
  await shot('qr-decode')
  await app.evaluate(({ clipboard }) => {
    clipboard.writeText = (value) => {
      globalThis.qrText = value
    }
  })
  await button('复制结果').click()
  await button('已复制').waitFor()
  assert.equal(await app.evaluate(() => globalThis.qrText), latest)
  await upload.setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('bad') })
  await area.getByText(/无法读取图片/).waitFor()
  assert.equal(await result.inputValue(), '')
  assert.ok(await button('复制结果').isDisabled())
  const supply = (type, bytes) =>
    area.getByRole('button', { name: '选择图片文件' }).evaluate(
      async (target, { type, bytes }) => {
        const transfer = new DataTransfer()
        const file = new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], 'qr.png', {
          type: 'image/png'
        })
        transfer.items.add(file)
        if (type === 'paste')
          document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true }))
        else target.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true }))
      },
      { type, bytes }
    )
  await supply('paste', png)
  await area.getByText('解析成功').waitFor()
  assert.equal(await result.inputValue(), latest)
  await runMenu('清空')
  await area.getByText('点击或拖放图片到这里').waitFor()
  assert.equal(await result.inputValue(), '')
  await supply('drop', await readFile(file + '.png', 'base64'))
  await area.getByText('解析成功').waitFor()
  assert.equal(await result.inputValue(), latest)
  await upload.setInputFiles({
    name: 'blank.webp',
    mimeType: 'image/webp',
    buffer: Buffer.from(blank, 'base64')
  })
  await area.getByText(/未识别到二维码/).waitFor()
  assert.equal(await result.inputValue(), '')
  assert.ok(await button('复制结果').isDisabled())
  await upload.setInputFiles({
    name: 'photo.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg, 'base64')
  })
  await area.getByText('解析成功').waitFor()
  assert.equal(await result.inputValue(), latest)
  assert.deepEqual(await area.getByLabel('原图预览').evaluate((c) => [c.width, c.height]), [2048, 1365])
  await shot('qr-photo')
  const { default: sharp } = await import('sharp')
  const badOrientation = []
  for (const format of ['webp', 'jpeg', 'png'])
    for (const orientation of [6, 8]) {
      const name = 'rotated-' + orientation + '.' + format
      const code = await sharp(Buffer.from(svg), { density: 196 }).png().toBuffer()
      const buffer = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: 'white' } })
        .composite([{ input: code }])
        .withMetadata({ orientation })
        .toFormat(format)
        .toBuffer()
      await upload.setInputFiles({ name, mimeType: 'image/' + format, buffer })
      await area.getByText(name, { exact: true }).waitFor()
      if ((await result.inputValue()) !== latest) badOrientation.push(name)
      assert.deepEqual(await area.getByLabel('原图预览').evaluate((c) => [c.width, c.height]), [1024, 2048])
    }
  assert.deepEqual(badOrientation, [])
  await area.getByRole('tab', { name: '生成二维码' }).click()
  assert.equal(await input.inputValue(), latest)
  await area.getByLabel('导出格式').selectOption('PNG')
  await size.fill('128')
  await input.fill('1'.repeat(7089))
  await area.getByText(/图片尺寸过小/).waitFor()
  assert.ok((await save.isDisabled()) && (await copy.isDisabled()))
  await runMenu('清空')
  await area.getByText('0 字节').waitFor()
  assert.equal(await input.inputValue(), '')
  assert.ok((await copy.isDisabled()) && (await save.isDisabled()))
  assert.deepEqual(errors, [])
  console.log(
    'PASS QR preview, PNG/SVG exports, capacity, clipboard, file/drop/paste decoding, recovery and clear'
  )
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
