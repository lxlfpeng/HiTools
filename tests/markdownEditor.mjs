import { _electron as electron } from 'playwright-core'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const dir = await mkdtemp(join(tmpdir(), 'hitools-md-editor-'))
let app, page, area, source
const button = (name) => area.getByRole('button', { name, exact: true })
const tab = (name) => area.getByRole('tab', { name, exact: true })
const tool = (type) => area.locator('.vditor-toolbar [data-type="' + type + '"]')
before(async () => {
  const executablePath = process.env.HITOOLS_EXECUTABLE
  app = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + dir]
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(5000)
  await page.getByRole('navigation').getByRole('button', { name: 'Markdown 管理器' }).click()
  area = page.locator('.md-workspace')
  source = area.locator('.md-source .cm-content')
  await source.waitFor()
})
after(async () => {
  await app?.close()
  await rm(dir, { recursive: true, force: true })
})
async function open(name, text) {
  const path = join(dir, name)
  await writeFile(path, text)
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    dialog.showMessageBoxSync = () => 1
  }, path)
  await button('打开文件').click()
  await tab(name).waitFor()
  return path
}
async function saved(path) {
  await area.getByText('已保存', { exact: true }).waitFor()
  return readFile(path, 'utf8')
}
test('切换标签后仍能撤销已自动保存的删除，重做和选区互相隔离', async () => {
  const path = await open('undo.md', 'original body')
  await source.press('ControlOrMeta+a')
  await source.press('Backspace')
  assert.equal(await saved(path), '')
  await open('other.md', 'other')
  await tab('undo.md').click()
  await source.press('ControlOrMeta+z')
  assert.equal(await saved(path), 'original body')
  await button('即时渲染').click()
  await button('分屏预览').click()
  await tool('redo').click()
  assert.equal(await saved(path), '')
  await tab('other.md').click()
  await source.press('ControlOrMeta+z')
  assert.equal(await source.innerText(), 'other')
})
test('多行加粗、列表和代码块保留原有混合换行', async () => {
  const text = 'one\r\ntwo\nthree\rfour'
  const path = await open('mixed.md', text)
  for (const [action, expected] of [
    ['bold', '**' + text + '**'],
    ['list', '- one\r\n- two\n- three\r- four'],
    ['code', '```\n' + text + '\n```\n\n']
  ]) {
    await source.press('ControlOrMeta+a')
    await tool(action).click()
    await button('保存').click()
    assert.equal(await saved(path), expected)
    await tool('undo').click()
    await button('保存').click()
    assert.equal(await saved(path), text)
  }
})
test('加粗和斜体可独立开关', async () => {
  const path = await open('inline.md', '**text**')
  await source.press('ControlOrMeta+Home')
  for (let i = 0; i < 2; i++) await source.press('ArrowRight')
  for (let i = 0; i < 4; i++) await source.press('Shift+ArrowRight')
  for (const [action, expected] of [
    ['italic', '***text***'],
    ['bold', '*text*'],
    ['bold', '***text***'],
    ['italic', '**text**'],
    ['bold', 'text']
  ]) {
    await tool(action).click()
    await button('保存').click()
    assert.equal(await saved(path), expected)
  }
})
test('新建空文档、删除最后标题后清空大纲', async () => {
  await open('toc.md', '# chapter')
  await area.locator('.vditor-preview h1').waitFor()
  await button('文档大纲').click()
  const entry = area.locator('.vditor-outline').getByText('chapter', { exact: true })
  await entry.first().waitFor()
  await button('新建').click()
  assert.equal(await entry.count(), 0)
  await tab('toc.md').click()
  await entry.first().waitFor()
  await source.press('ControlOrMeta+a')
  await source.press('Backspace')
  assert.equal(await entry.count(), 0)
})

test('打开其他文件不会丢失已清空的未命名文档及其撤销记录', async () => {
  await button('新建').click()
  const name = await area.getByRole('tab', { selected: true }).innerText()
  await source.focus()
  await page.keyboard.insertText('scratch content')
  await source.press('ControlOrMeta+a')
  await source.press('Backspace')
  await open('next.md', 'next')
  assert.equal(await tab(name).count(), 1)
  await tab(name).click()
  await source.press('ControlOrMeta+z')
  assert.equal(await source.innerText(), 'scratch content')
})

test('隐藏后释放分屏预览，返回时保留正文和撤销记录', async () => {
  const path = await open('idle.md', '## chapter')
  const heading = area.locator('.vditor-preview h2')
  await heading.waitFor()
  await source.press('ControlOrMeta+End')
  await page.keyboard.insertText(' two')
  assert.equal(await saved(path), '## chapter two')
  const go = (name) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  await page.clock.install()
  await go('时间戳转换')
  await area.waitFor({ state: 'hidden' })
  await page.clock.fastForward(31000)
  await heading.waitFor({ state: 'detached' })
  await go('Markdown 管理器')
  await heading.waitFor()
  assert.equal(await heading.innerText(), 'chapter two')
  assert.equal(await source.innerText(), '## chapter two')
  await source.press('ControlOrMeta+z')
  assert.equal(await saved(path), '## chapter')
})
