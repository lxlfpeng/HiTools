import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const profile = await mkdtemp(join(tmpdir(), 'hitools-code-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
let app
try {
  app = await electron.launch({ executablePath, args, timeout: 15000 })
  const p = await app.firstWindow()
  p.setDefaultTimeout(5500)
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text())
  })
  const page = p.locator('.page-host:visible')
  const side = (name) => p.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  const button = (name) => page.getByRole('button', { name, exact: true })
  const tab = (name) => page.getByRole('tab', { name, exact: true })
  const send = (cmd) =>
    app.evaluate(
      ({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('document:command', cmd),
      cmd
    )
  const shot = async (name) => {
    if (process.env.HITOOLS_SHOTS)
      await p.screenshot({ path: join(process.env.HITOOLS_SHOTS, name + '.png'), scale: 'css' })
  }
  const source = join(profile, 'code.YML'),
    dest = join(profile, 'formatted.yaml')
  await writeFile(source, '\ufeffa: [x, y]')
  await app.evaluate(
    ({ dialog }, [source, dest]) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: dest })
    },
    [source, dest]
  )
  await side('代码格式化')
  const input = page.locator('.format-editor').first().locator('.cm-content')
  const output = page.locator('.format-editor').last().locator('.cm-content')
  await tab('SQL').click()
  await input.click()
  await p.keyboard.insertText('select id,name from users where id=:userId')
  await page.getByLabel('关键字大写').check()
  await input.press('Control+Enter')
  await page.getByText('格式化完成').waitFor()
  assert.match(await output.innerText(), /SELECT\n  id,/)
  assert.match(await input.innerText(), /^select id,name/)
  await page.getByLabel('自动换行').uncheck()
  assert.ok(await button('保存文件').isEnabled())
  await page.getByRole('combobox').selectOption('4')
  assert.ok(await button('保存文件').isDisabled())
  await button('格式化').click()
  await page.getByText('格式化完成').waitFor()
  assert.match(await output.innerText(), /SELECT\n    id,/)
  await shot('code-sql')
  await button('用作输入').click()
  assert.match(await input.innerText(), /SELECT\n    id,/)
  assert.ok(await button('保存文件').isDisabled())
  await send('open')
  await page.getByRole('tab', { name: 'YAML', selected: true }).waitFor()
  assert.match(await input.innerText(), /a: \[x, y\]/)
  await input.press('ControlOrMeta+Enter')
  await page.getByText('格式化完成').waitFor()
  await send('save')
  async function checkSavedFile() {
    for (let i = 0; i < 100; i++) {
      const value = await readFile(dest, 'utf8').catch(() => null)
      if (value !== null) return assert.equal(value, 'a:\n    - x\n    - y\n')
      await p.waitForTimeout(20)
    }
    assert.fail('formatted file was not saved')
  }
  await checkSavedFile()
  for (const [language, text, expected] of [
    ['HTML', '<article><h1>中文</h1><p>内容</p></article>', '    <h1>中文</h1>'],
    ['CSS', 'a{color:red;}', '    color: red;'],
    ['JavaScript', 'function f(){return 42;}', '    return 42;'],
    ['XML', '<root><item/></root>', '    <item/>']
  ]) {
    await tab(language).click()
    await button('清空').click()
    await p.keyboard.insertText(text)
    await button('格式化').click()
    await page.getByText('格式化完成').waitFor()
    assert.ok((await output.innerText()).includes(expected))
  }
  await button('清空').click()
  await p.keyboard.insertText('<a>\n</b>')
  await button('格式化').click()
  await page.getByText(/第 2 行/).waitFor()
  console.log('PASS formatting, shortcuts, read, save and error recovery')
  await side('内容对比')
  const left = page.getByLabel('原始文本', { exact: true }),
    right = page.getByLabel('新版文本', { exact: true })
  await left.fill('old\nkeep\nend')
  await right.focus()
  await send('open')
  await p.waitForFunction(
    () => document.querySelector('.diff-page textarea[aria-label="新版文本"]').value === 'a: [x, y]'
  )
  assert.equal(await left.inputValue(), 'old\nkeep\nend')
  await right.fill('new\nkeep\nmore\nend')
  await right.press('Control+Enter')
  await page.getByText(/新增 1.*修改 1/).waitFor()
  assert.equal(await page.locator('mark').count(), 2)
  await button('下一处').click()
  await page.getByText('2 / 2').waitFor()
  await button('下一处').click()
  await page.getByText('1 / 2').waitFor()
  await shot('diff-text')
  async function clearCommand() {
    await send('clear')
    await p.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
  }
  await page.locator('.diff-scroll').first().click()
  await clearCommand()
  assert.equal(await right.inputValue(), 'new\nkeep\nmore\nend')
  assert.equal(await left.inputValue(), 'old\nkeep\nend')
  assert.ok(await page.locator('.diff-scroll').first().isVisible())
  await tab('编辑文本').click()
  await button('交换左右').click()
  assert.equal(await right.inputValue(), 'old\nkeep\nend')
  await button('交换左右').focus()
  await clearCommand()
  assert.equal(await left.inputValue(), 'new\nkeep\nmore\nend')
  assert.equal(await right.inputValue(), 'old\nkeep\nend')
  await left.focus()
  await send('clear')
  await p.waitForFunction(() => document.querySelector('.diff-page textarea').value === '')
  assert.equal(await right.inputValue(), 'old\nkeep\nend')
  const prefix = 'line\n'.repeat(1000) + 'x'.repeat(500)
  await left.fill(prefix)
  await right.fill(prefix + '!')
  await button('开始对比').click()
  await p.waitForFunction(() => {
    const views = [...document.querySelectorAll('.diff-scroll')]
    return views.length === 2 && views.every((v) => v.scrollLeft > 0 && v.scrollTop > 0)
  })
  await page
    .locator('.diff-scroll')
    .first()
    .evaluate((el) => (el.scrollTop = 100))
  await p.waitForFunction(() => document.querySelectorAll('.diff-scroll')[1].scrollTop === 100)
  await button('下一处').click()
  await p.waitForFunction(() => document.querySelectorAll('.diff-scroll')[1].scrollTop > 20000)
  console.log('PASS text alignment, swap, active side file import, synchronized scroll and navigation')
  await tab('编辑文本').click()
  await button('JSON 对比').click()
  const a = '{"user":{"id":1,"city":"上海"},"keep":true}',
    b = '{"keep":true,"user":{"id":2,"city":"北京"}}'
  await left.fill(a)
  await right.fill(b)
  await right.press('ControlOrMeta+Enter')
  await page.getByText(/修改 2/).waitFor()
  assert.equal(await page.getByText('user.id').count(), 2)
  await shot('diff-json')
  await page.getByLabel('仅显示差异').check()
  assert.ok(!(await page.locator('.diff-scroll').first().innerText()).includes('keep'))
  await button('全部收起').click()
  assert.equal(await page.locator('.diff-line').count(), 2)
  await button('下一处').click()
  assert.equal(await page.getByText('user.city').count(), 2)
  await page.locator('.diff-scroll').getByText(/北京/).waitFor()
  await tab('编辑文本').click()
  await left.fill('[1,2]')
  await right.fill('[1,\n]')
  await button('开始对比').click()
  await page.getByText(/第 2 行/).waitFor()
  assert.equal(await right.evaluate((el) => document.activeElement === el && el.selectionStart), 4)
  await right.fill('[2,1]')
  await page.getByLabel('忽略数组顺序').check()
  await button('开始对比').click()
  await page.getByText(/JSON 内容一致.*忽略数组顺序/).waitFor()
  assert.ok(await button('下一处').isDisabled())
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 620))
  if (await p.getByTitle('切换到深色').isVisible()) await p.getByTitle('切换到深色').click()
  await page.locator('.diff-scroll').first().waitFor()
  await shot('diff-compact')
  await send('tool:format')
  await page.getByText(/第 2 行/).waitFor()
  assert.equal(await input.innerText(), '<a>\n</b>')
  await shot('code-compact')
  assert.ok(
    await page
      .locator('.code-page .flat-row')
      .evaluateAll((rows) => rows.every((el) => el.scrollWidth <= el.clientWidth))
  )
  await send('tool:diff')
  await page.getByText(/JSON 内容一致/).waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS JSON paths, filtering, folding, error location and workspace retention')
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
