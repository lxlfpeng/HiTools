import { _electron as electron } from 'playwright-core'
import { mkdtemp, writeFile, readFile, rm, mkdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const profile = await mkdtemp(join(tmpdir(), 'hitools-review-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
let app
try {
  app = await electron.launch({ executablePath, args, timeout: 15000 })
  const p = await app.firstWindow()
  const errors = []
  p.on('pageerror', (error) => errors.push(error.message))
  p.setDefaultTimeout(12000)
  const side = (name) => p.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  const button = (name) => p.getByRole('button', { name, exact: true }).click()
  const editor = p.locator('.json-document:visible .cm-content')
  const send = (cmd) =>
    app.evaluate(
      ({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('document:command', cmd),
      cmd
    )
  async function check(title, run) {
    try {
      await run()
      console.log('PASS', title)
    } catch (e) {
      console.error('FAIL', title, e.message.slice(0, 300))
      process.exitCode = 1
    }
  }
  const file = join(profile, 'test.json')
  await writeFile(file, 'abc')
  const setPath = (path) =>
    app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, path)
  await check('legacy session migrates only after disk write', async () => {
    await p.locator('.shell').waitFor()
    await p.evaluate(() =>
      localStorage.setItem(
        'hitools.json.tabs',
        JSON.stringify({ tabs: [{ created: 1, name: 'legacy', text: '123' }], selected: 0 })
      )
    )
    await p.reload()
    await p.locator('.shell').waitFor()
    assert.equal(JSON.parse(await readFile(join(profile, 'session.json'), 'utf8')).tabs[0].text, '123')
    assert.equal(await p.evaluate(() => localStorage.getItem('hitools.json.tabs')), null)
    await p.getByTitle('设置', { exact: true }).click()
    await p.getByRole('switch', { name: '启动时恢复上次会话' }).click()
    await p.keyboard.press('Escape')
  })
  await side('哈希计算')
  await p.getByRole('tab', { name: '文件哈希' }).click()
  await setPath(file)
  await button('选择文件')
  await p.getByText('900150983cd24fb0d6963f7d28e17f72').waitFor()
  await check('progress completes', async () =>
    assert.equal(await p.locator('.file-info progress').evaluateAll((els) => els[0]?.position), 1)
  )
  await setPath(join(profile, 'missing'))
  await button('选择文件')
  await p
    .getByText(/读取失败|无法读取文件/)
    .first()
    .waitFor()
  await check('no stale hash', async () => assert.equal(await p.getByLabel('MD5').textContent(), ''))
  await side('时间戳转换')
  await p.locator('.shift input').fill('-1')
  await check('negative offset', async () =>
    assert.match(await p.locator('.columns output').last().innerText(), /非负整数/)
  )
  await check('calendar retains time', async () => {
    const field = p.locator('.columns .date-input input').first()
    await field.fill('2024-02-28 14:15:16')
    assert.equal(await p.locator('input[type=date]').count(), 0)
    await p.getByTitle('选择日期').first().click()
    await check('calendar numbers align with weekday headings', async () => {
      const day = p.locator('.calendar .days button').first()
      assert.equal(await day.evaluate((el) => getComputedStyle(el).justifyContent), 'center')
    })
    await button('29')
    assert.equal(await field.inputValue(), '2024-02-29 14:15:16')
  })
  await check('batch accepts mixed rows and renders a window', async () => {
    const area = p.locator('.batch textarea')
    await area.fill('0\n'.repeat(200) + 'bad')
    await area.press('Control+Enter')
    await p.getByText(/成功 200/).waitFor()
    assert.ok((await p.locator('.batch-grid tbody tr').count()) < 40)
  })
  await side('文本处理')
  await check('background statistics and conversion', async () => {
    const area = p.locator('.text-page textarea').first()
    await area.click()
    await p.keyboard.insertText('Hello\n'.repeat(2400))
    await p.getByText(/字符 14400/).waitFor()
    await p.getByRole('tab', { name: '内容处理' }).click()
    await button('处理')
    await p.waitForFunction(() => document.querySelector('.text-page textarea[readonly]').value === 'Hello\n')
  })
  await check(
    'punctuation preserves links without consuming surrounding prose in both text paths',
    async () => {
      await p.getByRole('tab', { name: '标点转换' }).click()
      await button('英文转中文')
      const input = p.locator('.text-page textarea').first()
      for (const count of [1, 250]) {
        await input.fill('见(https://example.org/a(b)?q=1,2),邮箱:hello@example.com。\n'.repeat(count))
        await button('转换')
        await p.waitForFunction(
          (expected) => document.querySelector('.text-page textarea[readonly]').value === expected,
          '见（https://example.org/a(b)?q=1,2），邮箱：hello@example.com。\n'.repeat(count)
        )
      }
    }
  )
  await side('JSON 格式化')
  await editor.click()
  await p.keyboard.insertText('{"keep":123}')
  await check('save as JSON confirms the actual target before replacing', async () => {
    const base = join(profile, 'save')
    await writeFile(base + '.json', 'existing')
    const target = () => readFile(base + '.json', 'utf8')
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
      dialog.showMessageBox = async () => ({ response: 1 })
    }, base)
    assert.equal(await p.evaluate(() => window.desktop.saveText('new', 'example.json')), false)
    assert.equal(await target(), 'existing')
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
    })
    assert.equal(await p.evaluate(() => window.desktop.saveText('new', 'example.json')), true)
    assert.equal(await target(), 'new')
  })
  await p.getByRole('tab').dblclick()
  await p.getByRole('dialog').waitFor()
  await check('rename uses the workspace palette', async () =>
    assert.equal(await p.locator('dialog[open] .rename-field').count(), 1)
  )
  await send('clear')
  await p.waitForTimeout(150)
  await check('block clear during rename', async () => assert.equal(await editor.innerText(), '{"keep":123}'))
  await p.keyboard.press('Escape')
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  await button('清空')
  await check('context menu paste formats and builds a preview', async () => {
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('document:paste')
      ipcMain.handle('document:paste', () => '{"context":123}')
    })
    await editor.click({ button: 'right' })
    await p.getByRole('menuitem', { name: '粘贴' }).click()
    await p.getByRole('treeitem', { name: 'context : 123' }).waitFor()
    assert.equal(await editor.locator('.cm-line').count(), 3)
  })
  await button('清空')
  await check('previous from first match wraps to final page', async () => {
    await editor.click()
    await p.keyboard.insertText('x'.repeat(5000))
    const search = p.getByLabel('搜索内容', { exact: true })
    await search.fill('x')
    await p.getByText('1/5000', { exact: true }).waitFor()
    await search.press('Shift+Enter')
    await p.getByText('5000/5000', { exact: true }).waitFor()
    await p.locator('.json-match').waitFor()
    await search.press('Escape')
  })
  await button('清空')
  await writeFile(file, '{"slow":true}')
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => {
      await new Promise((r) => setTimeout(r, 600))
      return { canceled: false, filePaths: [path] }
    }
  }, file)
  await send('open')
  await p.waitForTimeout(100)
  await p.getByTitle('关闭标签').click()
  await p.waitForTimeout(800)
  await check('late open never selects a missing tab', async () => assert.equal(await editor.count(), 1))
  await p.getByRole('tab').first().click()
  await editor.click()
  await p.keyboard.insertText('{"old":1}')
  await p.getByTitle('设置', { exact: true }).click()
  await p.getByRole('switch', { name: '启动时恢复上次会话' }).click()
  await p.keyboard.press('Escape')
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  const session = join(profile, 'session.json')
  await check('session on disk and reload veto on write failure', async () => {
    assert.equal(JSON.parse(await readFile(session, 'utf8')).tabs[0].text, '{"old":1}')
    await rename(session, session + '.old')
    await mkdir(session)
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 0
    })
    await editor.click()
    await p.keyboard.insertText('x')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].reload())
    await p.waitForTimeout(500)
    assert.match(await editor.innerText(), /x/)
    await rm(session, { recursive: true })
    await rename(session + '.old', session)
  })
  assert.deepEqual(errors, [])
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
