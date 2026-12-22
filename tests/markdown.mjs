import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const profile = await mkdtemp(join(tmpdir(), 'hitools-md-'))
const root = join(profile, '文档')
const dest = join(root, 'AI 笔记.md')
await mkdir(root)
let app
try {
  const executablePath = process.env.HITOOLS_EXECUTABLE
  app = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text() + ' ' + m.location().url)
  })
  const select = (path) =>
    app.evaluate(
      ({ dialog }, [root, path]) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
        dialog.showOpenDialog = async (_win, options) => ({
          canceled: false,
          filePaths: [options.properties.includes('openDirectory') ? root : path]
        })
        dialog.showMessageBoxSync = () => 1
      },
      [root, path]
    )
  await select(dest)
  const side = (name) => page.getByRole('navigation').getByRole('button', { name, exact: true })
  const area = page.locator('.page-host:visible')
  const button = (name) => area.getByRole('button', { name, exact: true })
  const editor = area.locator('[contenteditable=true]:visible').first()
  const paste = async (text, html = '', image = false, md = '') => {
    await editor.focus()
    await editor.evaluate(
      (el, [text, html, image, md]) => {
        const data = new DataTransfer()
        if (text) data.setData('text/plain', text)
        if (html) data.setData('text/html', html)
        if (md) data.setData('text/markdown', md)
        if (image) {
          const bytes = Uint8Array.from(
            atob(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
            ),
            (s) => s.charCodeAt(0)
          )
          data.items.add(new File([bytes], '截图.png', { type: 'image/png' }))
        }
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
        )
      },
      [text, html, image, md]
    )
  }
  const saved = async (path, match) => {
    for (let i = 0; i < 100; i++) {
      const value = await readFile(path, 'utf8').catch(() => null)
      if (value !== null && match.test(value)) return value
      await page.waitForTimeout(40)
    }
    assert.fail('未保存预期内容 ' + path + ' ' + (await readFile(path, 'utf8').catch(() => '')))
  }
  await page.locator('.shell').waitFor()
  assert.ok(await side('Markdown 管理器').isVisible(), '工具导航应包含 Markdown 管理器')
  await side('Markdown 管理器').click()
  const original =
    '原文\r\n\r\nA  \r\nB\r\n\r\n\r\n- [x] 一\r\n\r\n```kotlin\r\n  val a = 1\r\n```\r\n\r\n末段'
  const source = join(root, '编辑.md')
  await writeFile(source, '\ufeff' + original)
  await select(source)
  await button('打开文件').click()
  await area.getByRole('tab', { name: '编辑.md' }).waitFor()
  await editor.focus()
  await editor.press('ControlOrMeta+Home')
  await page.keyboard.insertText('新增')
  assert.equal(await saved(source, /新增/), '\ufeff新增' + original)
  await button('即时渲染').click()
  await button('分屏预览').click()
  await editor.press('ControlOrMeta+a')
  await editor.press('ControlOrMeta+b')
  const tool = (type) => area.locator('.vditor-toolbar [data-type="' + type + '"]')
  await tool('undo').click()
  await button('保存').click()
  await area.getByText('已保存', { exact: true }).waitFor()
  assert.equal(await readFile(source, 'utf8'), '\ufeff新增' + original)
  await button('关闭 编辑.md').click()
  const mixedBreaks = '混合\r\n换行  \n\t缩进\r末行\n'
  await writeFile(source, mixedBreaks)
  await button('打开文件').click()
  await area.getByRole('tab', { name: '编辑.md' }).waitFor()
  await editor.press('ControlOrMeta+Home')
  await page.keyboard.insertText('新增')
  await button('保存').click()
  assert.equal(await saved(source, /新增/), '新增' + mixedBreaks)
  await button('关闭 编辑.md').click()
  await paste('加粗')
  const split = async () => {
    const source = await editor.boundingBox()
    const preview = await area.locator('.vditor-preview').boundingBox()
    assert.ok(source.width >= preview.width * 0.85, '短文档也要保持等宽分屏')
  }
  await split()
  await editor.press('ControlOrMeta+Alt+2')
  await area.locator('.vditor-preview h2').filter({ hasText: '加粗' }).waitFor()
  await editor.press('ControlOrMeta+z')
  await area.locator('.vditor-preview h2').waitFor({ state: 'detached' })
  await editor.press('ControlOrMeta+Alt+8')
  await area.locator('.vditor-ir:visible').waitFor()
  await editor.press('ControlOrMeta+Alt+9')
  await area.locator('.md-source:visible').waitFor()
  await editor.press('ControlOrMeta+a')
  await tool('bold').click()
  await area.locator('.vditor-preview strong').filter({ hasText: '加粗' }).waitFor()
  await tool('undo').click()
  await area.locator('.vditor-preview strong').waitFor({ state: 'detached' })
  await tool('redo').click()
  await area.locator('.vditor-preview strong').waitFor()
  await editor.press('ControlOrMeta+a')
  await editor.press('Backspace')
  await select(dest)
  await paste(
    'Android 开发\n重要提示\n安装\n运行',
    '<h2>Android 开发</h2><p><strong>重要提示</strong> 与 <a href="https://example.org/a">链接</a></p><ul><li>安装<ul><li>运行</li></ul></li></ul><blockquote>引用</blockquote><pre><div>js<button>复制</button></div><code class="language-js"><span>if</span> (a &lt; b) {\n  log("```")\n}</code></pre><table><thead><tr><th>列</th><th>状态</th></tr></thead><tbody><tr><td>A|B</td><td><b>正常</b></td></tr></tbody></table><script>bad()</script>'
  )
  await button('保存').click()
  const value = await saved(dest, /Android/)
  for (const part of [
    '## Android 开发',
    '**重要提示**',
    '[链接](https://example.org/a)',
    '- 安装',
    '  - 运行',
    '> 引用',
    '````js\nif (a < b) {\n  log("```")\n}\n````',
    'A\\|B',
    '**正常**'
  ])
    assert.ok(value.includes(part), part + '\n' + value)
  assert.doesNotMatch(value, /复制|bad\(\)/)
  await button('关闭 AI 笔记.md').click()
  await button('打开文件夹').click()
  await button('AI 笔记.md').click()
  await area.locator('.vditor-preview h2:visible').waitFor()
  assert.equal(await area.locator('.vditor-preview tbody td').first().innerText(), 'A|B')
  await button('文档大纲').click()
  await area.locator('.vditor-outline').getByText('Android 开发').first().waitFor()
  if (process.env.HITOOLS_SHOTS)
    await page.screenshot({ path: join(process.env.HITOOLS_SHOTS, 'markdown.png'), scale: 'css' })
  await button('即时渲染').click()
  await area.locator('.vditor-ir:visible').waitFor()
  await button('所见即所得').click()
  await area.locator('.vditor-wysiwyg:visible').waitFor()
  if (process.env.HITOOLS_SHOTS)
    await page.screenshot({ path: join(process.env.HITOOLS_SHOTS, 'md-rich.png'), scale: 'css' })
  await button('保存').click()
  await button('分屏预览').click()
  await button('新建').click()
  const raw = '# 原文\n\n- [x] A  \n  下一行\n\n```kotlin\n  val x = 1\n```\n'
  const path = join(root, '源码.md')
  await select(path)
  await paste(raw, '<pre><span># 原文</span></pre>')
  await button('保存').click()
  assert.equal(await saved(path, /原文/), raw)
  assert.equal(await readFile(dest, 'utf8'), value)
  await side('文本处理').click()
  await side('Markdown 管理器').click()
  await editor.press('ControlOrMeta+End')
  await paste('\n\n**追加**')
  await saved(path, /追加/)
  await writeFile(path, '外部修改')
  await paste('第二次')
  await area
    .getByText(/外部修改/)
    .first()
    .waitFor()
  assert.equal(await readFile(path, 'utf8'), '外部修改')
  await button('新建').click()
  const imgPath = join(root, '截图.md')
  await select(imgPath)
  await paste('', '', true)
  await area.locator('.vditor-preview img').waitFor({ state: 'attached' })
  await button('保存').click()
  const img = await saved(imgPath, /!\[/)
  const file = img.match(/\((assets\/[\w-]+\.png)\)/)?.[1]
  assert.ok(file, img)
  assert.equal((await readFile(join(root, file)))[0], 137)
  await button('关闭 截图.md').click()
  await button('打开文件').click()
  await page.waitForFunction(
    () =>
      document.querySelector('.vditor-preview img')?.currentSrc.startsWith('data:image/png') &&
      document.querySelector('.vditor-preview img')?.naturalWidth === 1
  )
  await button('新建').click()
  const other = join(root, '另一个.md')
  await select(other)
  await paste(
    '重点\n任务\n公式',
    '<p><span style="font-weight:700">重点</span> <del>过时</del></p><ul><li><input type="checkbox" checked>任务</li></ul><p>公式 <span class="katex"><math><semantics><annotation encoding="application/x-tex">a^2</annotation></semantics></math><span aria-hidden="true">a2</span></span></p>'
  )
  await button('保存').click()
  const rich = await saved(other, /重点/)
  for (const part of ['**重点**', '~~过时~~', '- [x] 任务', '$a^2$']) assert.ok(rich.includes(part), rich)
  await button('新建').click()
  const rawPath = join(root, '原样.md')
  await select(rawPath)
  const literal = '---\ntitle: 范例\n---\n\n## 示例\n\n[文档](./a.md)  \n下一行'
  await paste('错误的回退', '<b>错误的回退</b>', false, literal)
  await editor.press('ControlOrMeta+s')
  assert.equal(await saved(rawPath, /示例/), literal)
  await button('新建').click()
  const formatted = join(root, '富文本.md')
  await select(formatted)
  await button('所见即所得').click()
  await paste('标题\n一\n二', '<h1>标题</h1><ol start="3"><li>一</li><li>二</li></ol>')
  await button('保存').click()
  assert.match(await saved(formatted, /标题/), /# 标题\n+3\. 一\n4\. 二/)
  await button('分屏预览').click()
  await area.locator('.vditor-preview h1:visible').waitFor()
  await button('新建').click()
  const listPath = join(root, '列表.md')
  await select(listPath)
  const list = '- 项目一\n  - 子项\n- 项目二'
  await paste(list, '<p>- 项目一<br>  - 子项<br>- 项目二</p>')
  await button('保存').click()
  assert.equal(await saved(listPath, /子项/), list)
  await button('新建').click()
  const mixedPath = join(root, '混合.md')
  await select(mixedPath)
  await paste('标题\n说明', '<h3>标题</h3><img src="blob:local" alt="流程图"><p>说明</p>', true)
  await area.locator('.vditor-preview h3').waitFor()
  await button('保存').click()
  const mixed = await saved(mixedPath, /说明/)
  assert.match(mixed, /### 标题[\s\S]*!\[流程图\]\(assets\/[^)]+\.png\)[\s\S]*说明/)
  await page.reload()
  await side('Markdown 管理器').click()
  await button('打开文件').click()
  await area.locator('.vditor-preview h3').waitFor()
  await page.waitForFunction(
    () =>
      document.querySelector('.vditor-preview img')?.currentSrc.startsWith('data:image/png') &&
      document.querySelector('.vditor-preview img')?.naturalWidth === 1
  )
  await button('即时渲染').click()
  await page.waitForFunction(
    () =>
      document.querySelector('.vditor-ir img')?.currentSrc.startsWith('data:image/png') &&
      document.querySelector('.vditor-ir img')?.naturalWidth === 1
  )
  await button('分屏预览').click()
  const copies = join(profile, 'backup')
  await mkdir(copies)
  const copied = join(copies, '副本.md')
  await select(copied)
  await button('另存为').click()
  assert.equal(await saved(copied, /说明/), mixed)
  const asset = mixed.match(/\((assets\/[^)]+)\)/)[1]
  assert.deepEqual(await readFile(join(copies, asset)), await readFile(join(root, asset)))
  if (await page.getByTitle('切换到深色').count()) await page.getByTitle('切换到深色').click()
  await area.locator('.vditor--dark').waitFor()
  await button('新建').click()
  const section = join(root, '拼接.md')
  await select(section)
  await page.keyboard.insertText('已有的笔记')
  await paste('重点', '<strong>重点</strong>')
  await paste('新段落\n第一项\n第二项', '<h2>新段落</h2><ul><li>第一项</li><li>第二项</li></ul>')
  await button('保存').click()
  assert.match(await saved(section, /新段落/), /已有的笔记\*\*重点\*\*\n+## 新段落\n+- 第一项\n- 第二项/)
  await button('新建').click()
  const piece = join(root, '代码片段.md')
  await select(piece)
  await paste('# 注释\n  print(1)', '<pre><code class="language-python"># 注释\n  print(1)</code></pre>')
  await button('保存').click()
  assert.equal(await saved(piece, /print/), '```python\n# 注释\n  print(1)\n```')
  await button('新建').click()
  await paste('# 流程图\n\n```mermaid\ngraph LR\n A-->B\n```\n\n$x^2$')
  await split()
  await area.locator('.vditor-preview .katex').first().waitFor()
  await area.locator('.vditor-preview .language-mermaid svg').first().waitFor()
  if (process.env.HITOOLS_SHOTS)
    await page.screenshot({ path: join(process.env.HITOOLS_SHOTS, 'markdown-dark.png'), scale: 'css' })
  assert.deepEqual(errors, [])
  console.log('Markdown 富文本、源码、磁盘重开、大纲、多标签、自动保存、冲突与图片验证通过')
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
