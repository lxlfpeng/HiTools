import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const profile = await mkdtemp(join(tmpdir(), 'hitools-json-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
let app
try {
  app = await electron.launch({ executablePath, args })
  const p = await app.firstWindow()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(5000)
  const button = (name) => p.getByRole('button', { name, exact: true }).click()
  await p.getByRole('navigation').getByRole('button', { name: 'JSON 格式化', exact: true }).click()
  const active = p.locator('.json-document:visible'),
    editor = active.locator('.cm-content')
  const search = active.getByLabel('搜索内容'),
    tree = active.locator('.node-tree'),
    table = active.locator('.node-table')
  const item = (name) => tree.getByRole('treeitem', { name, exact: true })
  const tabs = p.locator('.flat-tabs [role=tab]')
  const send = (cmd) =>
    app.evaluate(
      ({ BrowserWindow }, cmd) => BrowserWindow.getAllWindows()[0].webContents.send('document:command', cmd),
      cmd
    )
  const modal = p.locator('dialog[open]')
  async function dismissError() {
    const description = modal.locator('.flat-description')
    if (!(await description.isVisible())) return
    const message = await description.innerText()
    await modal.locator('.flat-ok').click()
    await modal.waitFor({ state: 'hidden' })
    return message
  }
  async function enter(text, format = true) {
    await button('清空')
    await editor.locator('.cm-line:only-child').filter({ hasText: /^$/ }).waitFor()
    await editor.focus()
    await p.keyboard.insertText(text)
    // Short fixtures fit in the DOM. Catch stale/duplicate input before
    // formatting it. Large documents may have virtualized lines or gaps.
    if (text.length <= 2000) {
      const lines = await editor.locator('.cm-line').allTextContents()
      assert.equal(lines.join('\n'), text, 'Unexpected editor input after clear')
    }
    if (!format) return
    await button('格式化')
    await active.locator('.parse-progress').waitFor({ state: 'hidden' })
    const message = await dismissError()
    if (message) throw new Error('Fixture format failed: ' + message)
  }
  async function check(label, test) {
    try {
      await test()
      console.log('PASS', label)
    } catch (error) {
      process.exitCode = 1
      const dialog = await dismissError()
      // A failed native copy can leave the context menu blocking subsequent clicks.
      if (await p.getByRole('menu').isVisible()) await p.keyboard.press('Escape')
      console.error('FAIL', label, error.message.slice(0, 185), dialog ?? '')
    }
  }
  await enter('{"name":"demo","items":[{"id":12,"name":"x"},{"id":13,"name":"y"}]}')
  await item('items').waitFor()
  await check('collapse promotes the selected branch', async () => {
    await button('全部展开')
    await item('id : 12').click()
    await button('全部收起')
    assert.equal(await item('items').getAttribute('aria-selected'), 'true')
    assert.deepEqual(await table.locator('tbody tr td:first-child').allTextContents(), ['[0]', '[1]'])
  })
  await check('root and row metrics', async () => {
    assert.equal(await item('JSON').locator('button').count(), 0)
    assert.equal((await item('items').boundingBox()).height, 19)
  })
  await check('search arrows keep keyboard focus', async () => {
    await search.fill('name')
    await p.getByText('1/3', { exact: true }).waitFor()
    await active.getByTitle('下一个 (Enter)').click()
    await p.keyboard.press('Shift+Enter')
    assert.equal(await active.locator('.node-search > span').innerText(), '1/3')
    await p.keyboard.press('Escape')
    assert.equal(await search.inputValue(), '')
  })
  await search.fill('')
  await check('table navigation', async () => {
    await item('JSON').click()
    await table.locator('tbody tr').first().click()
    await p.keyboard.press('ArrowDown')
    assert.deepEqual(await table.locator('tbody tr[aria-selected=true] td:first-child').allTextContents(), [
      'items'
    ])
  })
  await check('table column reorder and values follow header', async () => {
    const headers = table.locator('th')
    const a = await headers.first().boundingBox(),
      b = await headers.last().boundingBox()
    await p.mouse.move(a.x + 20, a.y + 10)
    await p.mouse.down()
    await p.mouse.move(b.x + 20, b.y + 10)
    await p.mouse.up()
    assert.deepEqual(await headers.allTextContents(), ['value', 'key'])
    assert.deepEqual(await table.locator('tbody tr').first().locator('td').allTextContents(), [
      'demo',
      'name'
    ])
  })
  await check('menu navigation', async () => {
    await tabs.first().click({ button: 'right' })
    await p.keyboard.press('ArrowDown')
    assert.equal(await p.locator('[role=menuitem]:focus').count(), 1)
  })
  await p.keyboard.press('Escape')
  await check('blank rename and unchanged default title stay automatic', async () => {
    const old = await tabs.first().innerText()
    await tabs.first().dblclick()
    await p.locator('.rename-field').fill('  ')
    await p.locator('.flat-ok').click()
    assert.equal(await p.locator('dialog[open]').count(), 0)
    assert.equal(await tabs.first().innerText(), old)
  })
  await check('layout switch', async () => {
    await send('layout')
    await active.locator('[aria-orientation=horizontal]').waitFor()
    await send('layout')
    await active.locator('[aria-orientation=horizontal]').waitFor({ state: 'hidden' })
    // The OS can constrain the window to a smaller display. Exclude the 5px divider.
    const split = active.locator(':scope > .flat-split')
    const available = await split.evaluate((el) => el.clientWidth - 5)
    assert.equal(
      await active.locator('.json-code').evaluate((el) => el.offsetWidth),
      Math.floor(available * 0.45)
    )
  })
  await check('matching bracket', async () => {
    await editor.focus()
    await p.keyboard.press('ControlOrMeta+ArrowDown')
    assert.ok(await editor.locator('.cm-matchingBracket').count())
  })
  await check('automatic closing brace and literal tab', async () => {
    await enter('{', false)
    await p.keyboard.press('Enter')
    assert.match(await editor.innerText(), /^\{\n\t\n\}/)
    await button('清空')
    await editor.focus()
    await p.keyboard.press('Tab')
    assert.equal(await editor.innerText(), '\t')
  })
  await check('Enter respects arrays, strings and an existing closer', async () => {
    for (const [text, expected] of [
      ['[', '[\n\t'],
      ['"word{', '"word{\n'],
      ['{\n}', '{\n\t\n}']
    ]) {
      await enter(text, false)
      if (text.includes('\n')) {
        await p.keyboard.press('ControlOrMeta+ArrowUp')
        await p.keyboard.press('ArrowRight')
      }
      await p.keyboard.press('Enter')
      assert.equal((await editor.locator('.cm-line').allTextContents()).join('\n'), expected)
    }
  })
  await check('long row skips syntax styles without disabling next row', async () => {
    await enter('["' + 'x'.repeat(17000) + '",\n"short"]', false)
    await editor.locator('.cm-line').nth(1).locator('.syntax-string').waitFor()
    assert.equal(await editor.locator('.cm-line').first().locator('.syntax-string').count(), 0)
  })
  await button('清空')
  const file = join(profile, 'sample.json')
  const open = async (text) => {
    await writeFile(file, text)
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, file)
    await send('open')
  }
  await check('open replaces clean auto tabs and resets history', async () => {
    await open('{"x":1}')
    await item('x : 1').waitFor()
    await editor.focus()
    await p.keyboard.press('ControlOrMeta+z')
    assert.equal(await editor.innerText(), '{\n    "x": 1\n}')
    await open('{"y":2}')
    await item('y : 2').waitFor()
    assert.equal(await tabs.count(), 1)
    assert.notEqual(await tabs.first().innerText(), 'sample.json')
  })
  await check('preserve draft and reuse only after saving', async () => {
    await enter('{"draft":1}', false)
    const n = await tabs.count()
    await open('{"z":3}')
    await item('z : 3').waitFor()
    assert.equal(await tabs.count(), n + 1)
    await tabs.last().getByTitle('关闭标签').click()
    assert.equal(await editor.innerText(), '{"draft":1}')
    const target = join(profile, 'saved.txt')
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
    }, target)
    await send('save')
    for (let i = 0; i < 50; i++) {
      if (await readFile(target, 'utf8').catch(() => null)) break
      await p.waitForTimeout(20)
    }
    assert.equal(await readFile(target, 'utf8'), '{"draft":1}')
    await open('{"saved":true}')
    await item('saved : true').waitFor()
    assert.equal(await tabs.count(), n)
  })
  await check(
    'cancel during read retains the old document, blocks save and ignores a late reply',
    async () => {
      const before = await editor.innerText()
      await app.evaluate(({ dialog }) => {
        dialog.showMessageBox = () =>
          new Promise((resolve) => {
            globalThis.resumeRead = () => resolve({ response: 0 })
          })
      })
      await open(Buffer.from([34, 0xd6, 0xd0, 34]))
      await active.getByText(/正在打开 sample.json/).waitFor()
      await send('save')
      await p.getByText(/文件正在打开/).waitFor()
      await button('确定')
      await button('取消')
      await app.evaluate(() => globalThis.resumeRead())
      await p.waitForTimeout(150)
      assert.equal(await editor.innerText(), before)
      await app.evaluate(({ dialog }) => {
        dialog.showMessageBox = async () => ({ response: 0 })
      })
      await open(Buffer.from([34, 0xd6, 0xd0, 34]))
      await item('JSON : "中"').waitFor()
      assert.equal(await editor.innerText(), '"中"')
    }
  )
  await check('empty file reports a parse error', async () => {
    await open('')
    await p.getByText(/请输入 JSON 内容/).waitFor({ timeout: 1300 })
    await button('确定')
  })
  await check('deep tree expansion stays virtualized and can be interrupted', async () => {
    await enter(JSON.stringify({ rows: Array.from({ length: 3000 }, (_, id) => ({ id })) }))
    await item('rows').waitFor()
    await active.evaluate((el) => {
      el.querySelector('[title="全部展开"]').click()
      el.querySelector('[aria-label="全部收起"]').click()
    })
    await p.waitForTimeout(180)
    assert.equal(await tree.locator('[role=treeitem]').count(), 2)
    await button('全部展开')
    await item('id : 0').waitFor()
    assert.ok((await tree.locator('[role=treeitem]').count()) < 65)
    await item('rows').click()
    await table.locator('tbody tr').first().click()
    await p.keyboard.press('Shift+End')
    await table.locator('tr[aria-selected=true]').getByText('[2999]', { exact: true }).waitFor()
    await p.keyboard.press('Shift+Home')
    await table.locator('tr[aria-selected=true]').getByText('[0]', { exact: true }).waitFor()
    await button('全部收起')
    await p.waitForTimeout(200)
    assert.deepEqual(await tree.locator('[role=treeitem]').allTextContents(), ['JSON', 'rows'])
  })
  await check('syntax error dialog points at the trailing comma problem without replacing text', async () => {
    const input = '{\n"x": [1,],\n"b": 3\n}'
    await enter(input, false)
    await button('格式化')
    const error = p.locator('dialog .flat-description')
    const message = await error.innerText()
    await button('确定')
    assert.match(message, /第 2 行，第 9 列/)
    assert.equal(await editor.innerText(), input)
  })
  await check('a single match reopens its branch and editor fold on every navigation', async () => {
    await enter('{"items":[{"name":"Summer"}]}')
    await item('items').waitFor()
    await search.fill('Summer')
    const target = item('name : "Summer"')
    await target.waitFor()
    const go = [
      () => search.press('Enter'),
      () => search.press('Shift+Enter'),
      () => active.getByTitle('下一个 (Enter)').click(),
      () => active.getByTitle('上一个 (Shift+Enter)').click()
    ]
    for (const navigate of go) {
      await button('全部收起')
      await active.locator('.cm-foldGutter .fold-arrow:visible').nth(1).click()
      await active.locator('.cm-foldPlaceholder').waitFor()
      await navigate()
      await target.waitFor({ timeout: 1200 })
      assert.equal(await target.getAttribute('aria-selected'), 'true')
      assert.equal(await active.locator('.json-match').innerText(), 'Summer')
      assert.equal(await table.getByText('Summer', { exact: true }).count(), 1)
    }
  })
  await search.fill('')
  await check('unescaping CRLF links the hit to the right tree and table row', async () => {
    await enter(JSON.stringify('{\r\n"a":10,\r\n"b":"Summer"\r\n}'), false)
    await button('反转义')
    const target = item('b : "Summer"')
    await target.waitFor()
    await search.fill('Summer')
    await active.locator('.json-match').waitFor()
    await table.getByText('Summer', { exact: true }).waitFor({ timeout: 1200 })
    assert.equal(await target.getAttribute('aria-selected'), 'true')
  })
  await search.fill('')
  const copyTable = () =>
    table.evaluate((el) => {
      const clipboardData = new DataTransfer()
      el.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData }))
      return clipboardData.getData('text/plain')
    })
  await check('unescape, edit, undo and escape preserve the original mixed newlines', async () => {
    const source = '{\r\n"a":10,\r"b":"Summer"\n}'
    await enter(JSON.stringify(source), false)
    await button('反转义')
    await item('b : "Summer"').waitFor()
    await button('压缩')
    await active.locator('.cm-line').filter({ hasText: '"a":10,"b":"Summer"' }).waitFor()
    await editor.focus()
    await p.keyboard.press('ControlOrMeta+z')
    await button('转义')
    await active.locator('.cm-line').filter({ hasText: '\\"Summer\\"' }).waitFor()
    assert.equal(await editor.innerText(), JSON.stringify(source).slice(1, -1))
  })
  await check('tree labels with multiline property names stay inside their rows', async () => {
    await enter(JSON.stringify({ first: 1, 'a\nb\nc': 2, last: 3, 'obj\nkey': { x: 1 } }))
    await item('last : 3').waitFor()
    assert.deepEqual(await tree.locator('[role=treeitem]').allTextContents(), [
      'JSON',
      'first : 1',
      'a b c : 2',
      'last : 3',
      'obj key'
    ])
  })
  await check('dragging across table text selects whole rows and copies displayed columns', async () => {
    await enter('{"a":1,"b":2,"c":3,"d":4}')
    await item('d : 4').waitFor()
    await item('JSON').click()
    const rows = table.locator('tbody tr')
    const start = await rows.nth(1).boundingBox(),
      end = await rows.nth(3).boundingBox()
    await p.mouse.move(start.x + 7, start.y + 8)
    await p.mouse.down()
    await p.mouse.move(end.x + 25, end.y + 8, { steps: 6 })
    await p.mouse.up()
    assert.equal(await copyTable(), '2\tb\n3\tc\n4\td')
    assert.equal(await p.evaluate(() => getSelection().toString()), '')
  })
  // Playwright's renderer focus can stay true after macOS activates another
  // application. Clipboard IPC checks the native window, so activate it first.
  async function focusClipboardWindow() {
    await app.evaluate(async ({ app, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      const deadline = Date.now() + 2500
      while (!win.isFocused()) {
        if (Date.now() >= deadline) throw new Error('Native window did not acquire clipboard focus')
        if (process.platform === 'darwin') app.focus({ steal: true })
        win.focus()
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    })
  }
  async function expectClipboard(expected) {
    // Check the native result, without printing unrelated clipboard data on failure.
    const deadline = Date.now() + 1500
    do {
      if (await p.evaluate(async (value) => (await window.desktop.pasteText()) === value, expected)) return
      await new Promise((resolve) => setTimeout(resolve, 30))
    } while (Date.now() < deadline)
    if (await p.locator('dialog[open]').count()) {
      await button('确定')
      assert.fail('Clipboard operation failed')
    }
    assert.fail('Clipboard did not receive ' + JSON.stringify(expected))
  }
  await check('table copy shortcut writes whole rows to the desktop clipboard', async () => {
    for (const expected of ['2\tb\n3\tc\n4\td', '2\tb\n3\tc']) {
      await focusClipboardWindow()
      await p.keyboard.press('ControlOrMeta+c')
      await expectClipboard(expected)
      await p.keyboard.press('Shift+ArrowUp')
    }
  })
  await check(
    'macOS JTable navigation keeps bare Home and End on the same row and reveals the active column',
    async () => {
      if (process.platform !== 'darwin') return
      await enter(JSON.stringify({ first: 1, second: 'x'.repeat(150), third: 3 }))
      await item('third : 3').waitFor()
      await item('JSON').click()
      await table
        .locator('tbody tr')
        .nth(1)
        .click({ position: { x: 12, y: 8 } })
      for (const key of ['End', 'Home']) {
        await p.keyboard.press(key)
        assert.deepEqual(await table.locator('tr[aria-selected=true] td:last-child').allTextContents(), [
          'second'
        ])
      }
      await p.keyboard.press('ArrowRight')
      assert.ok(await table.evaluate((el) => el.scrollLeft > 0))
      await p.keyboard.press('ArrowLeft')
      assert.equal(await table.evaluate((el) => el.scrollLeft), 0)
    }
  )
  await check('dragging past the viewport keeps selection as virtual rows are recycled', async () => {
    await enter(JSON.stringify({ more: Array.from({ length: 120 }, (_, i) => i) }))
    await item('more').click()
    const start = await table.locator('tbody tr').nth(1).boundingBox()
    const bounds = await table.boundingBox()
    await p.mouse.move(start.x + 12, start.y + 8)
    await p.mouse.down()
    try {
      await p.mouse.move(start.x + 14, bounds.y + bounds.height + 4, { steps: 4 })
      await p.waitForFunction(
        () => document.querySelector('.json-document:not([hidden]) .node-table').scrollTop > 200
      )
    } finally {
      await p.mouse.up()
    }
    const lines = (await copyTable()).split('\n')
    assert.ok(lines.length > Math.floor(bounds.height / 20))
    assert.equal(lines[0], '1\t[1]')
    assert.equal(lines.at(-1), lines.length + '\t[' + lines.length + ']')
  })
  await check('multiline cells keep fixed height and Shift+End reveals the last row', async () => {
    await enter(JSON.stringify({ values: Array(500).fill('a\nb\nc') }))
    await item('values').click()
    const first = table.locator('tbody tr').first()
    await first.click()
    assert.equal((await first.boundingBox()).height, 20)
    await p.keyboard.press('Shift+End')
    const last = table.locator('tr[aria-selected=true]').last()
    await last.getByText('[499]', { exact: true }).waitFor()
    const viewport = await table.boundingBox(),
      row = await last.boundingBox()
    assert.ok(row.y >= viewport.y + 25 && row.y + row.height <= viewport.y + viewport.height)
    await p.keyboard.press('Shift+Home')
    await table.locator('tr[aria-selected=true]').getByText('[0]', { exact: true }).waitFor()
    await p.keyboard.press('Shift+End')
    await table.locator('tr[aria-selected=true]').getByText('[499]', { exact: true }).waitFor()
    assert.ok((await table.locator('tbody tr').count()) < 65)
    assert.equal(await copyTable(), Array.from({ length: 500 }, (_, i) => 'a\nb\nc\t[' + i + ']').join('\n'))
  })
  await check(
    'Shift extends and shrinks selection, modifier click toggles and copy follows reordered columns',
    async () => {
      await enter('{"a":1,"b":2,"c":3,"d":4}')
      await item('a : 1').waitFor()
      await item('JSON').click()
      const row = table.locator('tbody tr')
      const keys = () => table.locator('tr[aria-selected=true] td:last-child').allTextContents()
      await row.nth(0).click()
      await p.keyboard.press('Shift+ArrowDown')
      assert.deepEqual(await keys(), ['a', 'b'])
      await row.nth(3).click({ modifiers: ['Shift'] })
      assert.deepEqual(await keys(), ['a', 'b', 'c', 'd'])
      await p.keyboard.press('Shift+ArrowUp')
      assert.deepEqual(await keys(), ['a', 'b', 'c'])
      await row.nth(1).click({ modifiers: ['ControlOrMeta'] })
      assert.deepEqual(await keys(), ['a', 'c'])
      assert.equal(await copyTable(), '1\ta\n3\tc')
      await row.nth(1).click()
      assert.deepEqual(await keys(), ['b'])
      await p.keyboard.press('ControlOrMeta+a')
      assert.deepEqual(await keys(), ['a', 'b', 'c', 'd'])
      await item('a : 1').click()
      assert.deepEqual(await keys(), [])
    }
  )
  await check('tree preserves escaped Unicode separators distinctly from spaces', async () => {
    await enter('{"lines":"A\\u2028B\\u2029C","plain":"A B C"}')
    await item('plain : "A B C"').waitFor()
    assert.deepEqual(await tree.locator('[role=treeitem]').allTextContents(), [
      'JSON',
      'lines : "A\\u2028B\\u2029C"',
      'plain : "A B C"'
    ])
  })
  await check(
    'tree range selection keeps first selected node in details and tracks the keyboard lead',
    async () => {
      await enter('{"a":1,"b":2,"c":3,"d":4}')
      const selected = () => tree.locator('[aria-selected=true]').allTextContents()
      await item('a : 1').click()
      await item('d : 4').click({ modifiers: ['Shift'] })
      assert.deepEqual(await selected(), ['a : 1', 'b : 2', 'c : 3', 'd : 4'])
      assert.equal(await table.locator('tbody td:last-child').innerText(), 'a')
      await p.keyboard.press('Shift+ArrowUp')
      assert.deepEqual(await selected(), ['a : 1', 'b : 2', 'c : 3'])
      await item('b : 2').click({ modifiers: ['ControlOrMeta'] })
      assert.deepEqual(await selected(), ['a : 1', 'c : 3'])
      await item('d : 4').click()
      await item('b : 2').click({ modifiers: ['Shift'] })
      assert.deepEqual(await selected(), ['b : 2', 'c : 3', 'd : 4'])
      assert.equal(await table.locator('tbody td:last-child').innerText(), 'b')
    }
  )
  const secondCell = async () => {
    await item('JSON').click()
    await table.locator('tbody tr').nth(1).locator('td').first().click()
  }
  const selectedKeys = () => table.locator('tbody tr[aria-selected=true] td:last-child').allTextContents()
  await check('Enter and Shift+Enter stay in the table and move by rows', async () => {
    await secondCell()
    for (const [key, want] of [
      ['Enter', 'c'],
      ['Shift+Enter', 'b'],
      ['Shift+Enter', 'a'],
      ['Shift+Enter', 'd'],
      ['Enter', 'a']
    ]) {
      await p.keyboard.press(key)
      assert.deepEqual(await selectedKeys(), [want])
    }
  })
  await check('Tab and Shift+Tab stay in the table and traverse cells', async () => {
    await secondCell()
    for (const [key, want] of [
      ['Tab', 'b'],
      ['Tab', 'c'],
      ['Shift+Tab', 'b'],
      ['Shift+Tab', 'b'],
      ['Shift+Tab', 'a']
    ]) {
      await p.keyboard.press(key)
      assert.equal(await table.evaluate((el) => el === document.activeElement), true)
      assert.deepEqual(await selectedKeys(), [want])
    }
  })
  await check('select all preserves table anchor and lead', async () => {
    await secondCell()
    await p.keyboard.press('ControlOrMeta+a')
    assert.deepEqual(await selectedKeys(), ['a', 'b', 'c', 'd'])
    await p.keyboard.press('ArrowDown')
    assert.deepEqual(await selectedKeys(), ['c'])
    await p.keyboard.press('ControlOrMeta+a')
    await p.keyboard.press('Shift+ArrowDown')
    assert.deepEqual(await selectedKeys(), ['c', 'd'])
  })
  await check('table traversal wraps inside disjoint selections without replacing them', async () => {
    await secondCell()
    await table
      .locator('tbody tr')
      .nth(3)
      .locator('td')
      .first()
      .click({ modifiers: ['ControlOrMeta'] })
    await p.keyboard.press('Enter')
    assert.deepEqual(await selectedKeys(), ['b', 'd'])
    await p.keyboard.press('ArrowLeft')
    assert.deepEqual(await selectedKeys(), ['b'])
  })
  await check('Shift clicking the anchor after select all contracts to that row', async () => {
    await secondCell()
    await p.keyboard.press('ControlOrMeta+a')
    await table
      .locator('tbody tr')
      .nth(1)
      .locator('td')
      .first()
      .click({ modifiers: ['Shift'] })
    assert.deepEqual(await selectedKeys(), ['b'])
  })
  const branches = '{"left":{"one":1,"two":2,"three":3},"right":4,"tail":5}'
  await check('collapsing a range preserves the surviving tree path before its promoted parent', async () => {
    await enter(branches)
    await item('left').waitFor()
    await button('全部展开')
    await item('one : 1').click()
    await item('right : 4').click({ modifiers: ['Shift'] })
    await item('left').locator('button').click()
    assert.deepEqual(await tree.locator('[aria-selected=true]').allTextContents(), ['left', 'right : 4'])
    assert.deepEqual(await table.locator('tbody td:last-child').allTextContents(), ['right'])
  })
  await check(
    'extending the tree selection clears stale detail rows even if the first path stays',
    async () => {
      await item('left').click()
      await table.locator('tbody tr').nth(1).click()
      assert.deepEqual(await selectedKeys(), ['two'])
      await item('right : 4').click({ modifiers: ['Shift'] })
      assert.deepEqual(await selectedKeys(), [])
    }
  )
  await check('tree select all includes the root and only expanded paths', async () => {
    await item('right : 4').click()
    await p.keyboard.press('ControlOrMeta+a')
    assert.deepEqual(await tree.locator('[aria-selected=true]').allTextContents(), [
      'JSON',
      'left',
      'right : 4',
      'tail : 5'
    ])
  })
  await check('macOS tree leaves selection in place for bare Home and End', async () => {
    if (process.platform !== 'darwin') return
    await item('right : 4').click()
    for (const key of ['End', 'Home']) {
      await p.keyboard.press(key)
      assert.equal(await item('right : 4').getAttribute('aria-selected'), 'true')
    }
    await p.keyboard.press('Shift+End')
    assert.deepEqual(await tree.locator('[aria-selected=true]').allTextContents(), ['right : 4', 'tail : 5'])
  })
  await check('tree shortcut copies selected labels in display order', async () => {
    await item('right : 4').click()
    await item('tail : 5').click({ modifiers: ['Shift'] })
    await focusClipboardWindow()
    await p.keyboard.press('ControlOrMeta+c')
    await expectClipboard('right : 4\ntail : 5')
  })
  await check('tree menu copies keys, values and paths to the native clipboard', async () => {
    await button('全部展开')
    for (const [action, expected] of [
      ['复制Key', 'one'],
      ['复制Value', '1'],
      ['复制 路径', 'left.one'],
      ['复制Key+Value', '"one": 1']
    ]) {
      await item('one : 1').click({ button: 'right' })
      await focusClipboardWindow()
      await p.getByRole('menuitem', { name: action, exact: true }).click()
      await expectClipboard(expected)
    }
  })
  await check('editor context copy writes the actual selection', async () => {
    await editor.click()
    await p.keyboard.press('ControlOrMeta+a')
    await editor.click({ button: 'right' })
    await focusClipboardWindow()
    await p.getByRole('menuitem', { name: '复制', exact: true }).click()
    await expectClipboard(JSON.stringify(JSON.parse(branches), null, 4))
  })
  await check('tree copy keeps surrogate escapes and valid Unicode pairs', async () => {
    await enter('{"bad":"\\ud800","ok":"😀"}')
    for (const [label, value] of [
      ['bad : "\\ud800"', '\\ud800'],
      ['ok : "😀"', '😀']
    ]) {
      await item(label).click({ button: 'right' })
      await focusClipboardWindow()
      await p.getByRole('menuitem', { name: '复制Value', exact: true }).click()
      await expectClipboard(value)
    }
  })
  await check('search toolbar reacts to measured count width and keeps a usable field', async () => {
    const preview = active.locator('.json-part.preview')
    const counter = preview.locator('.node-search > span')
    const expand = preview.locator('button[title="全部展开"] span')
    await enter(JSON.stringify(Array(10).fill('needle')))
    await search.fill('needle')
    try {
      await preview.getByText('1/10', { exact: true }).waitFor()
      await preview.evaluate((el) => (el.style.width = '480px'))
      await expand.waitFor()
      await counter.evaluate((el) => (el.style.fontSize = '38px'))
      await expand.waitFor({ state: 'hidden', timeout: 1500 })
      await preview.evaluate((el) => el.style.removeProperty('width'))
      await counter.evaluate((el) => el.style.removeProperty('font-size'))
      const grip = await active.locator(':scope > .flat-split > .divider-grip').boundingBox()
      await p.mouse.move(grip.x + 2, grip.y + 25)
      await p.mouse.down()
      await p.mouse.move(grip.x + 330, grip.y + 25, { steps: 12 })
      await p.mouse.up()
      assert.equal((await preview.boundingBox()).width, 300)
      await counter.waitFor({ state: 'hidden' })
      // Swing measures the bordered field (including its clear button).
      const field = await preview.locator('.node-search label').boundingBox()
      if (process.platform === 'darwin') assert.ok(Math.abs(field.width - 80) < 1)
      assert.ok((await search.boundingBox()).width >= 40)
      assert.match(await search.getAttribute('title'), /1\/10/)
    } finally {
      await counter.evaluate((el) => el.style.removeProperty('font-size'))
      await preview.evaluate((el) => el.style.removeProperty('width'))
      await search.fill('')
      await send('layout')
      await active.locator('[aria-orientation=horizontal]').waitFor()
      await send('layout')
      await active.locator('[aria-orientation=horizontal]').waitFor({ state: 'hidden' })
    }
  })
  const siblings = '{"left":{"one":1,"two":2},"right":{"three":3,"four":4},"tail":5}'
  const detailKeys = () => table.locator('tbody td:last-child').allTextContents()
  await check('collapse moves an already selected parent behind surviving paths', async () => {
    await enter(siblings)
    await item('left').waitFor()
    await button('全部展开')
    await item('left').click()
    await item('three : 3').click({ modifiers: ['Shift'] })
    await item('left').locator('button').click()
    assert.deepEqual(await detailKeys(), ['three', 'four'])
  })
  await check('collapse all promotes branches in tree order after reverse selection', async () => {
    await enter(siblings)
    await item('left').waitFor()
    await button('全部展开')
    await item('three : 3').click()
    await item('one : 1').click({ modifiers: ['ControlOrMeta'] })
    await button('全部收起')
    assert.deepEqual(await tree.locator('[aria-selected=true]').allTextContents(), ['left', 'right'])
    assert.deepEqual(await detailKeys(), ['one', 'two'])
    await p.keyboard.press('ArrowDown')
    assert.deepEqual(await detailKeys(), ['tail'])
  })
  await check('reselecting an unchanged tree interval preserves the selected table row', async () => {
    await enter(siblings)
    await item('left').click()
    await table.locator('tbody tr').nth(1).click()
    await item('left').click({ modifiers: ['Shift'] })
    assert.deepEqual(await selectedKeys(), ['two'])
  })
  await check('clear a search-linked range but keep an independent selection', async () => {
    await enter(siblings)
    await item('left').waitFor()
    try {
      await search.fill('one')
      await item('one : 1').waitFor()
      await item('two : 2').click({ modifiers: ['Shift'] })
      const selected = tree.locator('[aria-selected=true]')
      assert.deepEqual(await selected.allTextContents(), ['one : 1', 'two : 2'])
      await active.getByTitle('清除搜索').click()
      await selected.first().waitFor({ state: 'detached' })
      assert.deepEqual(await detailKeys(), [])
      await search.fill('three')
      await item('three : 3').waitFor()
      await item('tail : 5').click()
      await search.fill('')
      assert.deepEqual(await detailKeys(), ['tail'])
    } finally {
      await search.fill('')
    }
  })
  await check('tree clipboard retains original key line breaks for scalar and object labels', async () => {
    await enter(JSON.stringify({ 'a\nb': 1, 'a b': 2, 'obj\r\nkey': { x: 1 } }))
    await item('a b : 1').click()
    await item('obj key').click({ modifiers: ['Shift'] })
    await focusClipboardWindow()
    await p.keyboard.press('ControlOrMeta+c')
    await expectClipboard('a\nb : 1\na b : 2\nobj\r\nkey')
  })
  await check('search Tab skips toolbar controls and reaches the tree', async () => {
    await search.focus()
    await p.keyboard.press('Tab')
    assert.ok(await tree.evaluate((el) => el === document.activeElement))
  })
  await check('scope menu is right aligned and exposes a single checked radio choice', async () => {
    const gear = active.locator('button[title^="搜索范围"]')
    const menu = p.getByRole('menu')
    try {
      await gear.click()
      const box = await gear.boundingBox()
      const popup = await menu.boundingBox()
      assert.ok(Math.abs(box.x + box.width - popup.x - popup.width) < 1)
      assert.deepEqual(await menu.getByRole('menuitemradio', { checked: true }).allTextContents(), ['全部'])
      await menu.getByRole('menuitemradio', { name: '节点' }).click()
      await gear.click()
      assert.deepEqual(await menu.getByRole('menuitemradio', { checked: true }).allTextContents(), ['节点'])
      await menu.getByRole('menuitemradio', { name: '全部' }).click()
    } finally {
      if (await menu.isVisible()) await p.keyboard.press('Escape')
    }
  })
  await check('unexpected format dialog fails its fixture and leaves the next case usable', async () => {
    await assert.rejects(enter('{}{}'), /只能输入一个 JSON 值/)
    assert.equal(await modal.count(), 0)
    await enter(siblings)
    await item('left').waitFor()
  })
  await check('rapid editor changes start one search only after the last edit', async () => {
    await enter('{"name":"Summer"}')
    await item('name : "Summer"').waitFor()
    await search.fill('Summer')
    await active.locator('.json-match').waitFor()
    await p.evaluate(() => {
      const send = Worker.prototype.postMessage
      window.searchCalls = []
      Worker.prototype.postMessage = function (data, ...args) {
        if (data.query) window.searchCalls.push([data.text, performance.now()])
        return send.call(this, data, ...args)
      }
      window.restoreSearchProbe = () => {
        Worker.prototype.postMessage = send
      }
    })
    try {
      await editor.focus()
      await p.keyboard.press('ControlOrMeta+ArrowUp')
      await p.keyboard.type('1234567890', { delay: 8 })
      const lastEdit = await p.evaluate(() => performance.now())
      await active.locator('.json-match').waitFor()
      const calls = await p.evaluate(() => window.searchCalls)
      assert.equal(calls.length, 1)
      assert.ok(calls[0][0].startsWith('1234567890'))
      assert.ok(calls[0][1] - lastEdit >= 150)
    } finally {
      await p.evaluate(() => window.restoreSearchProbe())
      await search.fill('')
    }
  })
  assert.deepEqual(errors, [])
} finally {
  await app?.close()
  await rm(profile, { force: true, recursive: true })
}
