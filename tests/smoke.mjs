import { checkJsonAppearance } from './jsonAppearance.mjs'
import { checkFolding } from './folding.mjs'
import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const profile = await mkdtemp(join(tmpdir(), 'hitools-test-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
const errors = []
let app
// Renderer clicks bypass macOS title-bar hit testing. Check the native drag
// regions at the button too, including any overlapping sibling title bar.
async function toggleSidebar(page, expand) {
  const toggle = page.getByTitle(expand ? '展开侧栏' : '收起侧栏')
  const regions = await toggle.evaluate((button) => {
    const rect = button.getBoundingClientRect()
    const layers = document.elementsFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    return {
      button: getComputedStyle(button).getPropertyValue('-webkit-app-region'),
      overlappingDrag: layers.some(
        (layer) =>
          !layer.contains(button) && getComputedStyle(layer).getPropertyValue('-webkit-app-region') === 'drag'
      )
    }
  })
  assert.deepEqual(regions, { button: 'no-drag', overlappingDrag: false }, '侧栏按钮被窗口拖动区域覆盖')
  await toggle.click()
  assert.equal(await page.getByRole('button', { name: 'JSON 工具', exact: true }).isVisible(), expand)
}

async function start() {
  app = await electron.launch({ executablePath, args, timeout: 15000 })
  const page = await app.firstWindow({ timeout: 10000 })
  page.on('pageerror', (error) => {
    errors.push(error)
    console.error(error)
  })
  page.on('console', (message) => {
    if (message.type() === 'error') console.error(message.text())
  })
  page.setDefaultTimeout(4000)
  await page.locator('.shell').waitFor()
  return page
}
try {
  const page = await start()
  const button = (name) => page.getByRole('button', { name, exact: true })
  const entry = (name) => page.locator('.entry').filter({ hasText: name })
  const shot = async (name) => {
    await page.waitForTimeout(200)
    await page.screenshot({ path: 'release/' + name + '.png', scale: 'css' })
  }
  await page.mouse.move(5, 100)
  await shot('overview')
  const nav = page.getByRole('navigation')
  const side = (name) => nav.getByRole('button', { name, exact: true })
  const group = side('JSON 工具')
  assert.equal(await group.getAttribute('aria-expanded'), 'true')
  assert.equal(await nav.getByRole('button', { expanded: true }).count(), 6)
  assert.equal(await page.locator('.card').count(), 16)
  assert.ok(await entry('密码生成器').isVisible())
  assert.ok(await entry('应用统计').isVisible())
  assert.ok(await side('应用统计').isVisible())
  await group.click()
  assert.equal(await side('JSON 格式化').isVisible(), false)
  assert.ok(await side('时间戳转换').isVisible())
  assert.ok(await page.getByRole('heading', { name: '开发者工具箱' }).isVisible())
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  await button('收藏JSON 格式化').click()
  await page.getByTitle('我的收藏').click()
  assert.equal(await page.locator('.card').count(), 1)
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('#search').fill('json 格式化')
  assert.ok(await side('JSON 格式化').isVisible())
  assert.equal(await side('时间戳转换').isVisible(), false)
  await page.locator('#search').press('Escape')
  assert.equal(await group.getAttribute('aria-expanded'), 'false')
  await page.locator('#search').fill('json 格式化')
  await page.locator('#search').press('Enter')
  assert.equal(await group.getAttribute('aria-expanded'), 'true')
  assert.equal(await side('JSON 格式化').getAttribute('aria-current'), 'page')
  const input = page.locator('.page-host:visible').getByLabel('输入', { exact: true })
  const result = page.locator('.page-host:visible').getByLabel('结果', { exact: true })
  const editor = page.locator('.json-document:visible .cm-content')
  const jsonText = '{"name":"HiTools","enabled":true,"items":[1,2,null],"nested":{"x":10}}'
  await editor.click()
  await page.keyboard.insertText(jsonText)
  await button('格式化').click()
  await page.getByRole('treeitem', { name: 'JSON', exact: true }).click()
  await page.getByRole('cell', { name: 'HiTools' }).waitFor()
  assert.equal(await editor.locator('.cm-line').nth(1).innerText(), '    "name": "HiTools",')
  if ((await page.locator('.shell').getAttribute('data-theme')) === 'dark')
    await page.getByTitle('切换到浅色').click()
  await shot('json')
  await checkJsonAppearance(page)
  const bounds = await page
    .locator(
      '.json-document:visible .json-code, .json-document:visible .node-tree, .json-document:visible .node-table'
    )
    .evaluateAll((els) => els.map((e) => [e.offsetWidth, e.offsetHeight]))
  assert.deepEqual(bounds, [
    [408, 678],
    [360, 678],
    [202, 678]
  ])
  await page.getByTitle('更多编辑操作').click()
  await page.getByRole('menuitem', { name: '清除反斜杠' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('treeitem', { name: 'JSON', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '复制 节点内容带格式' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByTitle('全部展开', { exact: true }).click()
  await page.getByText('[2] : <null>', { exact: true }).waitFor()
  await page.getByRole('button', { name: '全部收起', exact: true }).click()
  const find = page.getByLabel('搜索内容', { exact: true })
  await find.fill('10')
  await page.getByRole('cell', { name: 'x', exact: true }).waitFor()
  await find.press('Escape')
  await button('压缩').click()
  await page.waitForFunction(
    () => document.querySelectorAll('.json-document:not([hidden]) .cm-line').length === 1
  )
  assert.equal(await editor.innerText(), jsonText)
  await button('转义').click()
  await page.waitForFunction(() =>
    document.querySelector('.cm-content').innerText.startsWith('{' + String.fromCharCode(92))
  )
  await button('反转义').click()
  await page.getByRole('treeitem', { name: 'JSON', exact: true }).click()
  assert.equal(await editor.innerText(), jsonText)
  await page.getByTitle('新建 JSON 标签 (Ctrl+N)').click()
  assert.equal(await page.getByRole('tab').count(), 2)
  await page.getByRole('tab').last().getByTitle('关闭标签').click()
  assert.equal(await editor.innerText(), jsonText)
  await page.getByTitle('后退').click()
  await page.getByTitle('最近使用').click()
  assert.equal(await page.locator('.card').count(), 1)
  await group.click()
  await entry('JSON 格式化').click()
  assert.equal(await side('JSON 格式化').getAttribute('aria-current'), 'page')
  await group.click()
  await side('我的收藏').click()
  await entry('JSON 格式化').click()
  assert.equal(await group.getAttribute('aria-expanded'), 'true')
  await page.getByTitle('工具总览').click()
  await entry('UUID').click()
  await button('生成 UUID').click()
  assert.match(await page.getByLabel('UUID v4').inputValue(), /^[0-9a-f]{8}-/)
  await page.getByTitle('后退').click()
  await entry('哈希计算').click()
  await input.fill('abc')
  await page.getByText(/^ba7816bf/).waitFor()
  assert.equal(await page.getByLabel('MD5').textContent(), '900150983cd24fb0d6963f7d28e17f72')
  await page.getByPlaceholder('粘贴预期哈希值，自动匹配算法（可选）').fill('900150983cd24fb0d6963f7d28e17f72')
  await page.getByText('MD5 匹配').waitFor()
  await page.getByTitle('后退').click()
  await entry('JWT').click()
  await input.fill('eyJhbGciOiJIUzI1NiJ9.eyJhIjoxfQ.test')
  await page.locator('.jwt .syntax-pane').filter({ hasText: 'HS256' }).waitFor()
  await page.getByRole('tab', { name: '字段说明' }).click()
  await page.getByText('签名算法').waitFor()
  await page.getByRole('tab', { name: '解析结果' }).click()
  await page.getByTitle('后退').click()
  await entry('文本处理').click()
  await input.fill('a\na\nb')
  await page.getByRole('tab', { name: '内容处理' }).click()
  await button('去重').click()
  await button('处理').click()
  assert.equal(await result.inputValue(), 'a\nb')
  await page.getByTitle('后退').click()
  await entry('时间戳').click()
  await page.getByLabel('时间戳', { exact: true }).fill('1700000000')
  await page.getByText('2023-11-15 06:13:20', { exact: true }).waitFor()
  await page.getByText('1 天', { exact: true }).waitFor()
  await button('填入示例').click()
  await button('批量转换').click()
  await page.locator('.batch-grid tbody tr').nth(2).waitFor()
  assert.equal(await page.locator('.batch-grid tbody tr').count(), 3)
  await page.getByTitle('后退').click()
  await page.getByTitle('设置', { exact: true }).click()
  await page.getByText('深色', { exact: true }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.mouse.move(5, 100)
  await page.evaluate(() => document.activeElement.blur())
  await shot('dark')
  for (const [title, id] of [
    ['哈希计算', 'hash'],
    ['JWT 解析', 'jwt'],
    ['文本处理', 'text'],
    ['时间戳转换', 'time']
  ]) {
    await side(title).click()
    await page.mouse.move(5, 100)
    if (id === 'time') await page.locator('.page-host:visible').evaluate((e) => (e.scrollTop = 0))
    await shot(id)
  }
  await side('工具总览').click()
  await side('JSON 格式化').click()
  assert.equal(await editor.innerText(), jsonText)
  await button('格式化').click()
  await page.getByRole('treeitem', { name: 'JSON', exact: true }).click()
  await page.mouse.move(5, 100)
  await shot('sidebar')
  await checkJsonAppearance(page)
  await checkFolding(page)
  await side('开发工具').click()
  assert.equal(await side('JWT 解析').isVisible(), false)
  assert.ok((await editor.innerText()).includes('HiTools'))
  await side('哈希计算').click()
  await page.getByText(/^ba7816bf/).waitFor()
  await group.click()
  await page.getByTitle('后退').click()
  assert.equal(await side('JSON 格式化').getAttribute('aria-current'), 'page')
  await page.getByTitle('工具总览').click()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 620))
  await toggleSidebar(page, false)
  await toggleSidebar(page, true)
  await toggleSidebar(page, false)
  await shot('small')
  await side('文本处理').click()
  await button('去重').waitFor()
  await page.getByTitle('工具总览').click()
  await button('列表视图').click()
  await page.waitForTimeout(200)
  await app.close()
  const saved = await readFile(join(profile, 'preferences.json'), 'utf8')
  assert.ok(!saved.includes('HiTools'))
  const again = await start()
  assert.equal(await again.locator('.shell').getAttribute('data-theme'), 'dark')
  assert.equal(await again.locator('.star[aria-pressed=true]').count(), 1)
  assert.equal(await again.locator('.cards.list').count(), 2)
  await toggleSidebar(again, true)
  assert.equal(
    await again.getByRole('button', { name: '开发工具', exact: true }).getAttribute('aria-expanded'),
    'false'
  )
  await again.getByRole('navigation').getByRole('button', { name: 'APK 分析', exact: true }).click()
  const apk = again.locator('.apk-page')
  await apk.getByRole('button', { name: '选择安装包' }).waitFor()
  await apk.locator('input[type=file]').setInputFiles({
    name: 'invalid.apk',
    mimeType: 'application/vnd.android.package-archive',
    buffer: Buffer.from('invalid')
  })
  await apk.getByRole('alert').filter({ hasText: '无法解析安装包' }).waitFor()
  await again.getByRole('navigation').getByRole('button', { name: 'ADB 管理', exact: true }).click()
  await again.getByRole('tab', { name: '概览', selected: true }).waitFor()
  assert.equal(await again.locator('.adb [role=tab]').count(), 10)
  await again.getByTitle('设置', { exact: true }).click()
  await again.getByRole('switch', { name: '记录最近使用的工具' }).click()
  await again.keyboard.press('Escape')
  await again.getByRole('dialog').waitFor({ state: 'hidden' })
  await again.getByTitle('最近使用').click()
  await again.getByText('最近使用已关闭').waitFor()
  assert.deepEqual(JSON.parse(await readFile(join(profile, 'preferences.json'), 'utf8')).recent, [])
  await again.getByTitle('设置', { exact: true }).click()
  await again.getByRole('switch', { name: '启动时恢复上次会话' }).click()
  await again.keyboard.press('Escape')
  await again.getByRole('dialog').waitFor({ state: 'hidden' })
  await again.getByRole('navigation').getByRole('button', { name: 'JSON 格式化', exact: true }).click()
  await again.locator('.cm-content').click()
  await again.keyboard.insertText('{"test":42}')
  await again.getByTitle('新建 JSON 标签 (Ctrl+N)').click()
  await again.getByRole('tab').first().click()
  await app.close()
  const restored = await start()
  await restored.getByRole('navigation').getByRole('button', { name: 'JSON 格式化', exact: true }).click()
  await restored.getByRole('treeitem', { name: 'test : 42' }).waitFor()
  assert.equal(await restored.getByRole('tab').count(), 2)
  await restored.getByTitle('设置', { exact: true }).click()
  await restored.getByRole('switch', { name: '启动时恢复上次会话' }).click()
  await assert.rejects(readFile(join(profile, 'session.json')), { code: 'ENOENT' })
  assert.equal(await restored.evaluate(() => localStorage.getItem('hitools.json.tabs')), null)
  assert.deepEqual(errors, [])
  console.log('Electron smoke tests passed')
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
