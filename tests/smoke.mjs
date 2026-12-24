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
  if (process.platform === 'darwin' && !expand) {
    const bar = await page.locator('.workspace > .bar').boundingBox()
    const sidebar = await page.locator('.shell > aside').boundingBox()
    assert.equal(sidebar.y, bar.y + bar.height, '收起后的侧栏分隔线应从窗口按钮下方开始')
    assert.equal(bar.x, sidebar.x, '标题栏应覆盖 macOS 窗口按钮区域')
  }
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
  assert.equal(await app.evaluate(({ app }) => app.getName()), 'HiTools')
  assert.equal(await page.title(), 'HiTools')
  return page
}
try {
  const page = await start()
  const windowSize = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
  const windowPosition = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getPosition())
  const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workAreaSize)
  assert.deepEqual(await windowSize(), [Math.min(1508, area.width), Math.min(916, area.height)])
  // Keep the JSON pane measurements below at their original reference size.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1190, 800))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const entry = (name) => page.locator('.card').filter({ hasText: name })
  const shot = async (name) => {
    await page.waitForTimeout(200)
    await page.screenshot({ path: 'release/' + name + '.png', scale: 'css' })
  }
  await page.mouse.move(5, 100)
  await shot('overview')
  const nav = page.getByRole('navigation')
  const side = (name) => nav.getByRole('button', { name, exact: true })
  const home = button('HiTools 返回首页')
  const crumb = page.locator('.bar .crumb')
  assert.equal(await crumb.textContent(), '首页')
  assert.equal(await side('工具总览').count(), 0)
  assert.equal(await side('我的收藏').count(), 0)
  assert.equal(await page.getByRole('button', { name: /收藏/ }).count(), 0)
  const recent = page.getByRole('region', { name: '最近使用' })
  assert.equal(await side('最近使用').count(), 0)
  assert.equal(await recent.count(), 0)
  const group = side('JSON 工具')
  assert.equal(await group.getAttribute('aria-expanded'), 'true')
  assert.equal(await nav.getByRole('button', { expanded: true }).count(), 6)
  assert.equal(await nav.locator('.group-title').first().textContent(), 'Android 工具')
  const androidTools = ['设备管理', 'APK 分析', '应用统计']
  assert.deepEqual(await nav.locator('#tools-android .tool-item').allTextContents(), androidTools)
  assert.deepEqual((await page.locator('.card b').allTextContents()).slice(0, 3), androidTools)
  assert.ok(await entry('颜色值转换').isVisible())
  assert.ok(await entry('图片 EXIF 查看').isVisible())
  assert.ok(await entry('图片压缩').isVisible())
  assert.equal(await page.locator('.card').count(), 18)
  const search = page.locator('#search')
  for (const name of ['JSON 转实体', '正则表达式', '加解密']) {
    assert.equal(await side(name).count(), 0)
    assert.equal(await entry(name).count(), 0)
    await search.fill(name)
    await page.getByText('没有匹配的工具', { exact: true }).waitFor()
    await search.press('Enter')
    assert.ok(await search.isVisible())
    await search.clear()
  }
  assert.ok(await entry('HTTP 接口测试').isVisible())
  assert.ok(await entry('Markdown 管理器').isVisible())
  assert.ok(await entry('密码生成器').isVisible())
  assert.ok(await entry('应用统计').isVisible())
  assert.ok(await side('应用统计').isVisible())
  await group.click()
  assert.equal(await side('JSON 格式化').isVisible(), false)
  assert.ok(await side('时间戳转换').isVisible())
  assert.ok(await page.getByRole('heading', { name: '开发者工具箱' }).isVisible())
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  await side('时间戳转换').click()
  assert.equal(await page.getByRole('button', { name: /收藏/ }).count(), 0)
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
  await page.getByTitle('设置', { exact: true }).click()
  const colors = page.getByRole('radiogroup', { name: '主题配色' })
  assert.equal(await colors.getByRole('radio').count(), 5)
  assert.ok(await colors.getByRole('radio', { name: '经典蓝' }).isChecked())
  await colors.getByRole('radio', { name: '翡翠绿' }).check()
  const primary = (locator) =>
    locator.evaluate((el) => getComputedStyle(el).getPropertyValue('--primary').trim())
  assert.equal(await primary(nav), '#07845e')
  assert.equal(await primary(editor), '#3066ea')
  await checkJsonAppearance(page)
  await colors.getByRole('radio', { name: '经典蓝' }).check()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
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
  await recent.waitFor()
  await group.click()
  await recent.getByRole('button', { name: 'JSON 格式化' }).click()
  assert.match(await crumb.textContent(), /^JSON 工具.*JSON 格式化$/)
  assert.equal(await side('JSON 格式化').getAttribute('aria-current'), 'page')
  assert.equal(await editor.innerText(), jsonText)
  await group.click()
  await home.locator('img').click()
  await recent.waitFor()
  assert.equal(await home.getAttribute('aria-current'), 'page')
  assert.equal(await crumb.textContent(), '首页')
  await entry('JSON 格式化').click()
  assert.equal(await group.getAttribute('aria-expanded'), 'true')
  await home.click()
  await page.locator('#search').fill('HEX RGB')
  assert.equal(await recent.count(), 0)
  await entry('颜色值转换').click()
  const colorField = (name) => page.getByRole('textbox', { name, exact: true })
  await colorField('HEX').fill('#3af0')
  assert.equal(await colorField('Android ARGB').inputValue(), '#0033AAFF')
  await colorField('RGB').fill('rgba(0, 255, 0, 0.5)')
  assert.equal(await colorField('HEX').inputValue(), '#00FF0080')
  await colorField('HSL').fill('hsl(240, 100%, 50%)')
  assert.equal(await colorField('HSV').inputValue(), 'hsv(240, 100%, 100%)')
  await colorField('HEX').fill('#xyz')
  assert.equal(await colorField('HEX').getAttribute('aria-invalid'), 'true')
  assert.equal(await colorField('RGB').inputValue(), 'rgb(0, 0, 255)')
  await colorField('HEX').press('Escape')
  assert.equal(await colorField('HEX').inputValue(), '#0000FF')
  await page.getByRole('slider', { name: '不透明度' }).press('Home')
  assert.equal(await colorField('Android ARGB').inputValue(), '#000000FF')
  await home.click()
  await side('颜色值转换').click()
  assert.equal(await colorField('HEX').inputValue(), '#0000FF00')
  await home.click()
  await entry('ID 生成器').click()
  const currentId = page.getByLabel('当前 ID')
  const firstId = await currentId.textContent()
  assert.match(firstId, /^[0-9a-f]{8}-[0-9a-f]{4}-4/)
  await button('重新生成').click()
  assert.notEqual(await currentId.textContent(), firstId)
  const size = page.getByRole('spinbutton', { name: '数量' })
  for (const count of ['', '0', '2.5', '1001']) {
    await size.fill(count)
    assert.ok(await button('生成列表').isDisabled())
  }
  await size.fill('3')
  for (const [name, format] of [
    ['UUID v1', /^[0-9a-f]{8}-[0-9a-f]{4}-1/],
    ['NanoID', /^[a-zA-Z0-9_-]{21}$/],
    ['CUID2', /^[a-z][a-z0-9]{23}$/],
    ['ULID', /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/],
    ['Snowflake (雪花算法)', /^\d{18,19}$/],
    ['MongoDB ObjectId', /^[a-f0-9]{24}$/]
  ]) {
    await button(name).click()
    assert.match(await currentId.textContent(), format)
    const list = page.getByLabel('生成列表结果')
    assert.ok(!(await list.isVisible()))
    await button('生成列表').click()
    const ids = (await list.inputValue()).split('\n')
    assert.equal(ids.length, 3)
    for (const id of ids) assert.match(id, format)
  }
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
  const version = await app.evaluate(({ app }) => app.getVersion())
  const about = page.getByRole('dialog').locator('.option').filter({ hasText: '版本' })
  assert.equal(await about.textContent(), 'HiTools版本 ' + version)
  await page.getByText('深色', { exact: true }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.mouse.move(5, 100)
  await page.evaluate(() => document.activeElement.blur())
  await shot('dark')
  assert.deepEqual(await recent.locator('.recent-tools button').allTextContents(), [
    '时间戳转换',
    '文本处理',
    'JWT 解析',
    '哈希计算',
    'ID 生成器',
    '颜色值转换'
  ])
  await recent.getByRole('button', { name: '清空记录' }).click()
  assert.equal(await recent.count(), 0)
  assert.equal(await page.locator('.card').count(), 18)
  for (const [title, id] of [
    ['颜色值转换', 'color'],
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
  await home.click()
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
  await home.click()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 620))
  await toggleSidebar(page, false)
  await toggleSidebar(page, true)
  await toggleSidebar(page, false)
  await shot('small')
  await side('文本处理').click()
  await button('去重').waitFor()
  await home.locator('img').click()
  await page.getByRole('heading', { name: '开发者工具箱' }).waitFor()
  await button('列表视图').click()
  await page.getByTitle('设置', { exact: true }).click()
  await colors.getByRole('radio', { name: '星云紫' }).check()
  assert.equal(await primary(nav), '#b69aff')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  await app.close()
  const saved = await readFile(join(profile, 'preferences.json'), 'utf8')
  assert.ok(!saved.includes('HiTools'))
  const again = await start()
  assert.deepEqual(await windowSize(), [900, 620], '重新启动后应恢复上次调整的主窗口大小')
  assert.equal(await again.locator('.shell').getAttribute('data-theme'), 'dark')
  assert.equal(await primary(again.getByRole('navigation')), '#b69aff')
  assert.ok(!('favorites' in JSON.parse(saved)))
  assert.equal(await again.locator('.cards.list').count(), 1)
  await toggleSidebar(again, true)
  assert.equal(
    await again.getByRole('button', { name: '开发工具', exact: true }).getAttribute('aria-expanded'),
    'false'
  )
  await again.locator('.card').filter({ hasText: '内容对比' }).click()
  const ignoreCase = again.getByRole('checkbox', { name: '忽略大小写' })
  assert.equal(await ignoreCase.evaluate((el) => getComputedStyle(el).accentColor), 'rgb(182, 154, 255)')
  await again.getByRole('navigation').getByRole('button', { name: 'APK 分析', exact: true }).click()
  const apk = again.locator('.apk-page')
  await apk.getByRole('button', { name: '选择安装包' }).waitFor()
  await apk.locator('input[type=file]').setInputFiles({
    name: 'invalid.apk',
    mimeType: 'application/vnd.android.package-archive',
    buffer: Buffer.from('invalid')
  })
  await apk.getByRole('alert').filter({ hasText: '无法解析安装包' }).waitFor()
  await again.getByRole('navigation').getByRole('button', { name: '设备管理', exact: true }).click()
  await again.getByRole('tab', { name: '概览', selected: true }).waitFor()
  assert.deepEqual(
    await again.getByRole('tablist', { name: '设备管理', exact: true }).getByRole('tab').allTextContents(),
    ['概览', '文件', '应用', '进程', '性能', '终端', '布局', '投屏', '日志']
  )
  await again.getByTitle('设置', { exact: true }).click()
  await again.getByRole('switch', { name: '记录最近使用的工具' }).click()
  await again.keyboard.press('Escape')
  await again.getByRole('dialog').waitFor({ state: 'hidden' })
  await again.getByRole('button', { name: 'HiTools 返回首页' }).click()
  await again.locator('#search').waitFor()
  assert.equal(await again.getByRole('region', { name: '最近使用' }).count(), 0)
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
  const moved = await app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const { x, y } = screen.getPrimaryDisplay().workArea
    win.setPosition(x + 36, y + 48)
    return win.getPosition()
  })
  await app.close()
  const restored = await start()
  assert.deepEqual(await windowSize(), [900, 620], '仅移动窗口时应保留已保存的大小')
  assert.deepEqual(await windowPosition(), moved, '仅移动窗口后重新启动应恢复上次的位置')
  await restored.getByRole('navigation').getByRole('button', { name: 'JSON 格式化', exact: true }).click()
  await restored.getByRole('treeitem', { name: 'test : 42' }).waitFor()
  assert.equal(await restored.getByRole('tab').count(), 2)
  await restored.getByTitle('设置', { exact: true }).click()
  await restored.getByRole('switch', { name: '启动时恢复上次会话' }).click()
  await assert.rejects(readFile(join(profile, 'session.json')), { code: 'ENOENT' })
  assert.equal(await restored.evaluate(() => localStorage.getItem('hitools.json.tabs')), null)
  const isMaximized = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMaximized())
  const changeWindowState = (action) =>
    app.evaluate(({ BrowserWindow }, action) => {
      const win = BrowserWindow.getAllWindows()[0]
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('窗口状态未改变: ' + action)), 4000)
        win.once(action, () => {
          clearTimeout(timer)
          resolve()
        })
        win[action]()
      })
    }, action)
  await changeWindowState('maximize')
  assert.equal(await isMaximized(), true)
  await app.close()
  await start()
  assert.equal(await isMaximized(), true, '仅最大化窗口后重新启动应保持最大化')
  await changeWindowState('minimize')
  await app.close()
  await start()
  assert.equal(await isMaximized(), true, '最小化后退出应恢复之前的最大化状态')
  await changeWindowState('unmaximize')
  assert.deepEqual(await windowSize(), [900, 620], '取消最大化后应恢复原大小')
  assert.deepEqual(await windowPosition(), moved, '取消最大化后应恢复原位置')
  await app.close()
  await start()
  assert.equal(await isMaximized(), false, '取消最大化后重新启动应保持普通窗口')
  assert.deepEqual(errors, [])
  console.log('Electron smoke tests passed')
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
