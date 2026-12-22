import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const profile = await mkdtemp(join(tmpdir(), 'hitools-hash-window-'))
const file = join(profile, '示例.txt')
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
const errors = []
let app, page, area
const button = (name) => area.getByRole('button', { name, exact: true })
const tab = (name) => area.getByRole('tab', { name, exact: true }).click()
const confirm = () => page.getByRole('dialog').getByRole('button', { name: '确定' }).click()
const list = () => area.locator('.history-list')
const count = (n) => area.getByText('共 ' + n + ' 条', { exact: true }).waitFor()
const shot = async (name) => {
  if (process.env.HITOOLS_SHOTS)
    await page.screenshot({ path: join(process.env.HITOOLS_SHOTS, name + '.png'), scale: 'css' })
}
const hash = (value) => createHash('sha256').update(value).digest('hex')
async function start() {
  app = await electron.launch({ executablePath, args, timeout: 15000 })
  page = await app.firstWindow({ timeout: 10000 })
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.setDefaultTimeout(7000)
  await page.getByRole('navigation').getByRole('button', { name: '哈希计算', exact: true }).click()
  area = page.locator('.hashes:visible')
}
try {
  await start()
  const preview = '  你好🌿\n' + 'A'.repeat(114)
  const original = preview + '-secret-tail'
  const fileContent = '哈希计算测试\n'
  await area.getByLabel('输入').fill(original)
  await area.getByText(hash(original), { exact: true }).waitFor()
  await button('清空').click()
  await button('计算').click()
  await area.getByText(hash(''), { exact: true }).waitFor()
  await tab('历史记录')
  await count(2)
  await list().getByRole('button').last().click()
  assert.equal(await area.locator('.history-source pre').textContent(), preview)
  assert.equal(await area.getByLabel('SHA-256').textContent(), hash(original))
  assert.ok(!(await area.innerText()).includes('-secret-tail'))
  await area.getByPlaceholder(/粘贴预期/).fill(hash(original))
  await area.getByText('SHA-256 匹配').waitFor()
  await tab('文件哈希')
  await writeFile(file, fileContent)
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, file)
  await button('选择文件').click()
  await area.getByText(hash(fileContent), { exact: true }).waitFor()
  await tab('历史记录')
  await count(3)
  await area.getByText('文件存在').waitFor()
  await rm(file)
  await list().getByText('已删除').waitFor()
  assert.equal(await area.getByLabel('SHA-256').textContent(), hash(fileContent))
  await shot('hash-history')
  await tab('文件哈希')
  await button('重新计算').click()
  await area.getByText(/读取失败/).waitFor()
  await tab('历史记录')
  await count(3)
  await app.close()
  await start()
  await tab('历史记录')
  await count(3)
  await list().getByText('已删除').waitFor()
  assert.equal(await area.locator('.history-source pre').textContent(), file)
  await writeFile(file, 'keep')
  await button('刷新').click()
  await list().getByText('已变更').waitFor()
  await button('文本').click()
  await count(2)
  await list().getByRole('button').last().click()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 620))
  if (await page.getByTitle('切换到深色').isVisible()) await page.getByTitle('切换到深色').click()
  await page.waitForFunction(() => innerWidth <= 900)
  await shot('hash-history-compact')
  assert.ok(await area.locator('.history-detail').evaluate((el) => el.scrollWidth === el.clientWidth))
  await button('删除记录').click()
  await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
  await count(2)
  await button('删除记录').click()
  await confirm()
  await count(1)
  assert.equal(await area.getByLabel('SHA-256').textContent(), hash(''))
  await button('清空文本记录').click()
  await confirm()
  await count(0)
  await button('全部').click()
  await count(1)
  await button('清空记录').click()
  await confirm()
  await area.getByText('暂无历史记录').waitFor()
  assert.equal(await readFile(file, 'utf8'), 'keep')
  await page.reload()
  await page.getByRole('navigation').getByRole('button', { name: '哈希计算', exact: true }).click()
  await tab('历史记录')
  await count(0)
  await tab('文件哈希')
  const size = 1024 * 1024
  for (const operation of ['truncate', 'replace', 'overwrite']) {
    await writeFile(file, Buffer.alloc(size, 65))
    await app.evaluate(
      ({ BrowserWindow, dialog }, { file, size, operation }) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
        // Modify the real file at the first nonzero progress event, before the next read.
        const wc = BrowserWindow.getAllWindows()[0].webContents
        const send = wc.send
        wc.send = function (channel, ...args) {
          if (channel === 'hash:progress' && args[0].percent > 0) {
            wc.send = send
            const fs = process.getBuiltinModule('node:fs')
            if (operation === 'truncate') fs.truncateSync(file)
            else if (operation === 'replace') {
              fs.renameSync(file, file + '.old')
              fs.writeFileSync(file, Buffer.alloc(size, 66))
            } else {
              fs.writeFileSync(file, Buffer.alloc(size, 66), { flag: 'r+' })
              fs.utimesSync(file, 100000, 100000)
            }
          }
          return send.call(this, channel, ...args)
        }
      },
      { file, size, operation }
    )
    await button('清空').click()
    await button('选择文件').click()
    await area
      .locator('.file-info span')
      .filter({ hasText: /计算完成|读取失败|文件已变更/ })
      .waitFor()
    assert.match(await area.locator('.file-info span').innerText(), /文件已变更/, operation)
    assert.ok(await button('复制全部').isDisabled())
    await tab('历史记录')
    await count(0)
    await tab('文件哈希')
  }
  await button('重新计算').click()
  await area.getByText(hash(Buffer.alloc(size, 66)), { exact: true }).waitFor()
  await tab('文本哈希')
  await page.clock.install()
  const text = area.getByLabel('输入')
  for (const value of ['a', 'ab', 'abc']) {
    await text.fill(value)
    await area.getByText(hash(value), { exact: true }).waitFor()
  }
  const previews = () =>
    page.evaluate(async () => (await window.desktop.hashHistory('text', 0)).rows.map((r) => r.preview))
  assert.deepEqual(await previews(), ['abc'])
  await button('计算').click()
  await tab('历史记录')
  await count(3)
  assert.deepEqual(await previews(), ['abc', 'abc'])
  await tab('文本哈希')
  await text.fill('abcd')
  await area.getByText(hash('abcd'), { exact: true }).waitFor()
  await button('清空').click()
  await text.fill('new')
  await area.getByText(hash('new'), { exact: true }).waitFor()
  assert.deepEqual(await previews(), ['new', 'abcd', 'abc', 'abc'])
  await page.clock.fastForward(5100)
  await text.fill('newer')
  await area.getByText(hash('newer'), { exact: true }).waitFor()
  await text.blur()
  await text.fill('last')
  await area.getByText(hash('last'), { exact: true }).waitFor()
  assert.deepEqual(await previews(), ['last', 'newer', 'new', 'abcd', 'abc', 'abc'])
  assert.deepEqual(errors, [])
  console.log(
    'PASS hash history: edit sessions, manual and empty text, preview, file mutation, restart, filtering, delete and clear'
  )
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
