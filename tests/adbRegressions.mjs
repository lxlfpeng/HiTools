import { decodeQr } from './qrDecode.mjs'
import { logPacket } from './fixtures/logcat.mjs'
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron as electron } from 'playwright-core'

const dir = await realpath(await mkdtemp(join(tmpdir(), 'hitools-adb-regression-')))
const file = (name) => join(dir, name)
const read = (name) => readFile(file(name), 'utf8')
const write = (name, data = '') => writeFile(file(name), data)
const remote = file('device')
const source = "测试 'original'.txt"
let app, page, panel
const nav = (name) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
const tab = (name) => page.getByRole('tab', { name, exact: true }).click()
const button = (name) => panel.getByRole('button', { name, exact: true })
const text = (name) => panel.getByText(name, { exact: true })
const dialog = () => page.getByRole('dialog')
async function until(check) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return
    await delay(25)
  }
  assert.fail('Condition did not become true: ' + check)
}
async function hold(action) {
  await write('hold')
  await action()
  await until(async () => (await readdir(dir)).includes('pending'))
}
async function release() {
  await rm(file('hold'))
  await until(async () => (await readdir(dir)).includes('released'))
  // Wait for the response to reach the renderer, including React effects.
  await page.waitForFunction(() => !document.querySelector('.adb')?.textContent.includes('正在执行…'))
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  )
}

before(async () => {
  await mkdir(remote)
  await copyFile(new URL('./fixtures/adb.sh', import.meta.url), file('adb'))
  await chmod(file('adb'), 0o700)
  await write('adb-path.txt', file('adb'))
  await write('initial-log', logPacket('preserved'))
  await write(source, 'replacement')
  const executablePath = process.env.HITOOLS_EXECUTABLE
  app = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + dir]
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(5000)
  panel = page.locator('.adb [role=tabpanel]:visible')
  await app.evaluate(({ app }, path) => app.setPath('pictures', path), dir)
  await app.evaluate(({ dialog }, path) => {
    dialog.showMessageBoxSync = () => 1
    dialog.showOpenDialog = async (_, opts) => ({
      canceled: false,
      filePaths: opts.title === '安装 APK' ? [path + '.apk', path + '.APK'] : [path]
    })
    dialog.showMessageBox = async () => ({ response: 0 })
  }, file(source))
})
beforeEach(async () => {
  for (const clip of await run('', 'captureHistory')) await run(clip.serial, 'closeMedia', clip.url)
  for (const name of [
    'hold',
    'late-exit',
    'scan-error',
    'late-ready',
    'restore-error',
    'fail-final',
    'probe-error',
    'late-swap',
    'stale-size',
    'replaced',
    'new-inode',
    'modified',
    'link-entry',
    'target-changed',
    'rename-race',
    'swap-on-pull',
    'wrong-wireless',
    'wireless-hold',
    'change-on-pull',
    'updated-path',
    'apk-update-on-pull',
    'installed-paths',
    'installed-other',
    'fail-apk',
    'wait-apk',
    'pulling-apk',
    'qr-name',
    'no-mdns',
    'qr-secret',
    'wifi-delay',
    'read-error',
    'swap-wireless',
    'changed-ip',
    'short-push',
    'change-source',
    'next-device',
    'reused',
    'reassign',
    'new-hardware',
    'swap-hardware',
    'reconnect-root',
    'partial-apk',
    'waitlog',
    'switch-install',
    'legacy-layout',
    'text-style',
    'rotated',
    'display',
    'delay-action',
    'doing',
    'layout-busy',
    'pending',
    'released',
    'interrupt',
    'new-log',
    'terminal-input',
    'local-race',
    'output',
    'ps',
    'top',
    'no-uid',
    'no-launcher',
    'slow-scan',
    'slow-owner',
    'wireless',
    'rooted',
    'no-root',
    'forward',
    'reverse',
    'scanning',
    'listing',
    'unavailable-folder',
    'preview-text',
    'packages',
    'frozen',
    'freeze-list',
    'ignore-change',
    'camera-granted',
    'deny-setting',
    'quick-state',
    'dev.a.state',
    'dev.b.state',
    'service-error',
    'switch-after-first',
    'fail-first'
  ])
    await rm(file(name), { force: true })
  await write('user', '0')
  await write('commands')
  await write('initial-log', logPacket('preserved'))
  await write('mutations')
  await page.evaluate(() => {
    localStorage.removeItem('adb.devices.wireless')
    localStorage.removeItem('adb.log.wrap')
    localStorage.removeItem('adb.process.onlyPackage')
    localStorage.removeItem('adb.application.layout')
    localStorage.removeItem('adb.application.columns')
    localStorage.removeItem('adb.layout.options')
  })
  await page.reload()
  await nav('设备管理')
  await page.getByLabel('选择设备').selectOption('review')
})
after(async () => {
  await rm(file('hold'), { force: true })
  await rm(file('scanning'), { force: true })
  await rm(file('waitlog'), { force: true })
  await app?.close()
  await rm(dir, { recursive: true, force: true })
})

const upload = () => page.evaluate((path) => window.desktop.adb.run('review', 'push', path), remote)
test('interrupted overwrite preserves the original and removes the partial transfer', async () => {
  await write('device/' + source, 'original')
  await write('interrupt')
  await assert.rejects(upload(), /transfer interrupted/)
  assert.equal(await read('device/' + source), 'original')
  assert.deepEqual(await readdir(remote), [source])
})
test('declining overwrite leaves the destination untouched and never starts a push', async () => {
  await write('device/' + source, 'original')
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 })
  })
  try {
    assert.equal(await upload(), '')
    assert.equal(await read('device/' + source), 'original')
    assert.doesNotMatch(await read('commands'), /^push /m)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
    })
  }
})
test('completed overwrite replaces the chosen file without leaving a staging file', async () => {
  await write('device/' + source, 'original')
  await upload()
  assert.equal(await read('device/' + source), 'replacement')
  assert.deepEqual(await readdir(remote), [source])
})
test('confirmed upload does not overwrite a change made during transfer', async () => {
  await write('device/' + source, 'original')
  await write('race', source)
  try {
    await assert.rejects(upload(), /目标文件已变化/)
    assert.equal(await read('device/' + source), 'concurrent')
    assert.deepEqual(await readdir(remote), [source])
  } finally {
    await rm(file('race'), { force: true })
  }
})
test('an unconfirmed file created during a new upload is never overwritten', async () => {
  await rm(join(remote, source), { force: true })
  await write('race', source)
  try {
    await assert.rejects(upload())
    assert.equal(await read('device/' + source), 'concurrent')
    assert.deepEqual(await readdir(remote), [source])
  } finally {
    await rm(file('race'))
  }
})
// Change only files in the isolated fixture while the native confirmation is open.
async function duringConfirmation(marker, task) {
  await app.evaluate(({ dialog }, path) => {
    globalThis.savedConfirm = dialog.showMessageBox
    dialog.showMessageBox = async () => {
      process.getBuiltinModule('node:fs').writeFileSync(path, '')
      return { response: 0 }
    }
  }, file(marker))
  try {
    await task()
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = globalThis.savedConfirm
      delete globalThis.savedConfirm
    })
  }
}

test('upload rejects a source truncated during confirmation before staging', async () => {
  await write('device/' + source, 'original')
  try {
    await duringConfirmation(source, () => assert.rejects(upload(), /本地文件已变化/))
    assert.doesNotMatch(await read('commands'), /^push /m)
    assert.equal(await read('device/' + source), 'original')
    assert.equal((await run('review', 'transfers'))[0].status, '失败')
  } finally {
    await write(source, 'replacement')
  }
})

for (const marker of ['short-push', 'change-source']) {
  test('upload never publishes an incomplete or changed file: ' + marker, async () => {
    await write('device/' + source, 'original')
    await write(marker)
    try {
      await assert.rejects(upload(), marker === 'short-push' ? /上传大小/ : /本地文件已变化/)
      assert.equal(await read('device/' + source), 'original')
      assert.deepEqual(await readdir(remote), [source])
      assert.equal((await run('review', 'transfers'))[0].status, '失败')
    } finally {
      await write(source, 'replacement')
    }
  })
}
test('upload accepts an intentionally empty file', async () => {
  await write(source)
  try {
    await upload()
    assert.equal(await read('device/' + source), '')
  } finally {
    await write(source, 'replacement')
  }
})

async function dropFiles(names) {
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.id = 'local-drop'
    document.body.appendChild(input)
  })
  await page.locator('#local-drop').setInputFiles(names.map(file))
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer()
    for (const file of document.querySelector('#local-drop').files) dataTransfer.items.add(file)
    document
      .querySelector('[role=tabpanel]:not([hidden]) .device-list')
      .dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
}
const selectedApps = () =>
  panel.locator('.device-apps .luna-icon-list-item[aria-selected=true], .device-apps tr.luna-data-grid-selected')
async function openAppMenu() {
  await until(() => panel.getByLabel('系统应用').isEnabled())
  await selectedApps().first().click({ button: 'right' })
  await page.getByRole('menu').waitFor()
}
async function runAppAction(name) {
  await openAppMenu()
  await moreItem(name).click()
}
async function checkAppAction(name, state) {
  await openAppMenu()
  const action = moreItem(name)
  if (state === 'absent') assert.equal(await action.count(), 0, name)
  else assert.equal(await action.isEnabled(), state === 'enabled', name)
  await page.keyboard.press('Escape')
}
async function selectFirst() {
  await text('First').click()
  await panel
    .getByRole('status')
    .getByText(/dev\.a/)
    .waitFor()
}
test('switching Android users during confirmation cancels uninstall', async () => {
  await tab('应用')
  await selectFirst()
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = () =>
      new Promise((resolve) => {
        globalThis.respond = resolve
      })
  })
  try {
    await runAppAction('卸载')
    await until(() => app.evaluate(() => !!globalThis.respond))
    await write('user', '10')
    await app.evaluate(() => globalThis.respond({ response: 0 }))
    await until(async () => !(await panel.getByRole('status').innerText()).includes('正在执行'))
    assert.equal(await read('mutations'), '')
    assert.match(await panel.getByRole('status').innerText(), /用户/)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
      delete globalThis.respond
    })
  }
})
test('a stale app list cannot clear data after a user switch', async () => {
  await tab('应用')
  await selectFirst()
  await write('user', '10')
  await runAppAction('清除数据')
  await until(async () => !(await panel.getByRole('status').innerText()).includes('正在执行'))
  assert.equal(await read('mutations'), '')
  assert.match(await panel.getByRole('status').innerText(), /用户/)
})
test('refreshing as a different user requires reselecting even the same package', async () => {
  await tab('应用')
  await selectFirst()
  await checkAppAction('卸载', 'enabled')
  await write('user', '10')
  await button('刷新').click()
  await panel
    .getByRole('status')
    .getByText(/用户 10/)
    .waitFor()
  assert.equal(await selectedApps().count(), 0)
})
test('a confirmed operation targets the numeric user owning the displayed list', async () => {
  await write('user', '10')
  await tab('应用')
  await selectFirst()
  await runAppAction('禁用')
  await until(async () => !!(await read('mutations')))
  assert.equal((await read('mutations')).trim(), 'pm disable-user --user 10 dev.a')
  await panel.locator('[data-package="dev.a"][data-state="已禁用"]').waitFor()
  assert.equal(
    await panel.locator('[data-package="dev.a"] img').evaluate((el) => getComputedStyle(el).filter),
    'grayscale(1)'
  )
  assert.match(await read('commands'), /query 10 dev\.a/)
  await text('First').click({ button: 'right' })
  assert.equal(await page.getByRole('menuitem', { name: '启用' }).isEnabled(), true)
  await page.keyboard.press('Escape')
})
test('APK installation explicitly selects the displayed Android user', async () => {
  await write('user', '10')
  await tab('应用')
  await text('First').waitFor()
  await button('安装 APK').click()
  await until(async () => (await read('commands')).includes('install '))
  await until(async () => (await read('commands')).match(/^install .*--user 10 /gm)?.length === 2)
})
test('a process belonging to another Android user cannot stop the current user’s package', async () => {
  await tab('进程')
  await text('u10_a1').click()
  assert.equal(await button('停止应用').isDisabled(), true)
  await text('u0_a1').click()
  await button('停止应用').click()
  await until(async () => !!(await read('mutations')))
  assert.equal((await read('mutations')).trim(), 'am force-stop --user 0 dev.a')
})
test('file preview formats XML and JSON locally and restores the original', async () => {
  await write('listing', '81b4|10|20|./layout.xml\n81b4|10|20|./data.JSON\n')
  const xml =
    '<?xml version="1.0"?><hierarchy><node index="0" text="a > b &amp; c" class="android.widget.FrameLayout"/><p>one <b>two</b> three</p><x xml:space="preserve"> <b/> </x><v><![CDATA[<info>]]></v></hierarchy>'
  await write('preview-text', xml)
  await tab('文件')
  await text('layout.xml').click()
  const preview = panel.locator('.device-preview')
  const lines = () => preview.locator('.cm-line').allTextContents()
  await button('查看原文').waitFor()
  assert.deepEqual(await lines(), [
    '<?xml version="1.0"?>',
    '<hierarchy>',
    '  <node',
    '    index="0"',
    '    text="a > b &amp; c"',
    '    class="android.widget.FrameLayout"/>',
    '  <p>one <b>two</b> three</p>',
    '  <x xml:space="preserve"> <b/> </x>',
    '  <v><![CDATA[<info>]]></v>',
    '</hierarchy>'
  ])
  const fold = preview.locator('.cm-foldGutter').getByTitle('折叠')
  await fold.last().click()
  await preview.locator('.cm-foldPlaceholder').waitFor()
  assert.ok(!(await lines()).some((line) => line.includes('index=')))
  await button('查看原文').click()
  assert.deepEqual(await lines(), [xml])
  await button('格式美化').click()
  await write('preview-text', '{"id":9007199254740993,"a":[true,null]}')
  await text('data.JSON').click()
  await preview.getByLabel('JSON 预览').waitFor()
  await button('查看原文').waitFor()
  assert.equal((await lines()).length, 7)
  await button('查看原文').click()
  assert.deepEqual(await lines(), ['{"id":9007199254740993,"a":[true,null]}'])
  await text('data.JSON').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '预览' }).click()
  await dialog().getByRole('button', { name: '查看原文' }).waitFor()
  assert.deepEqual(await dialog().locator('.cm-line').allTextContents(), [
    '{',
    '  "id": 9007199254740993,',
    '  "a": [',
    '    true,',
    '    null',
    '  ]',
    '}'
  ])
  assert.equal(await read('mutations'), '')
  await page.keyboard.press('Escape')
})
test('file preview keeps malformed or truncated XML and JSON readable', async () => {
  await write(
    'listing',
    '81b4|10|20|./bad.xml\n81b4|10|20|./dtd.xml\n81b4|10|20|./bad.json\n81b4|10|20|./large.json\n'
  )
  await tab('文件')
  const preview = panel.locator('.device-preview')
  for (const [name, raw] of [
    ['bad.xml', '<x><b></x>'],
    ['dtd.xml', '<!DOCTYPE x [<!ENTITY value "test">]><x>&value;</x>'],
    ['bad.json', '{"a":}']
  ]) {
    await write('preview-text', raw)
    await text(name).click()
    await preview.getByRole('alert').waitFor()
    assert.deepEqual(await preview.locator('.cm-line').allTextContents(), [raw])
  }
  await write('preview-text', '["' + 'x'.repeat(100000) + '"]')
  await text('large.json').click()
  await preview.getByText(/仅预览前/).waitFor()
  assert.equal(await button('格式美化').isDisabled(), true)
})
test('file preview preserves styled Android text and allows a DOCTYPE literal in CDATA', async () => {
  await write('listing', '81b4|10|20|./strings.xml\n81b4|10|20|./markup.xml\n')
  await tab('文件')
  const preview = panel.locator('.device-preview')
  const styled = '<string name="cta"><b>确认</b>　<i>支付</i></string>'
  const adjacent = '<string name="hi"><b>Hi</b><i>!</i></string>'
  const preserved = '<x xml:space="&#112;reserve"><a/>   <b/></x>'
  const cdata = '<htmlText><![CDATA[<!DOCTYPE html>]]></htmlText>'
  for (const [fileName, items] of [
    ['strings.xml', [styled, adjacent, preserved]],
    ['markup.xml', [cdata]]
  ]) {
    await write('preview-text', '<resources>' + items.join('') + '</resources>')
    await text(fileName).click()
    await button('查看原文').waitFor()
    assert.deepEqual(await preview.locator('.cm-line').allTextContents(), [
      '<resources>',
      ...items.map((item) => '  ' + item),
      '</resources>'
    ])
  }
})
test('file preview recognizes whole documents in logs and leaves mixed logs alone', async () => {
  await write(
    'listing',
    '81b4|10|20|./app.log\n81b4|10|20|./dump.log\n81b4|10|20|./data.log\n81b4|10|20|./settings.txt\n'
  )
  await tab('文件')
  const preview = panel.locator('.device-preview')
  const log = '[2026-05-01 11:01:02] INFO {"id":1}'
  await write('preview-text', log)
  await text('app.log').click()
  await preview.getByText(log, { exact: true }).waitFor()
  assert.equal(await button('格式美化').count(), 0)
  for (const [name, raw, formatted] of [
    ['dump.log', '<root><item/></root>', '<root>\n  <item/>\n</root>'],
    ['data.log', '{"id":1}', '{\n  "id": 1\n}'],
    ['settings.txt', '[1,2]', '[\n  1,\n  2\n]']
  ]) {
    await write('preview-text', raw)
    await text(name).click()
    await button('查看原文').waitFor()
    assert.deepEqual(await preview.locator('.cm-line').allTextContents(), formatted.split('\n'))
  }
})
test('file preview highlights source and formats five code languages on demand without executing or writing', async () => {
  const samples = [
    ['index.html', 'HTML', '<article><h1>标题</h1><p>正文</p></article>', '  <h1>标题</h1>'],
    ['code.js', 'JavaScript', 'function run(){throw Error("test")}run()', "  throw Error('test');"],
    ['style.css', 'CSS', 'body{color:red;}', '  color: red;'],
    ['query.sql', 'SQL', 'select id from users', '  id'],
    ['app.yaml', 'YAML', 'config: {enabled: true}', '  enabled: true']
  ]
  await write(
    'listing',
    [...samples.map(([name]) => name), 'bad.js', 'large.css']
      .map((name) => '81b4|10|20|./' + name + '\n')
      .join('')
  )
  await tab('文件')
  const preview = panel.locator('.device-preview')
  const lines = () => preview.locator('.cm-line').allTextContents()
  for (const [name, language, raw, formattedLine] of samples) {
    await write('preview-text', raw)
    await text(name).click()
    await preview.getByLabel(language + ' 预览').waitFor()
    assert.deepEqual(await lines(), [raw])
    await preview.locator('.cm-line span[class]').first().waitFor()
    await button('格式美化').click()
    await button('查看原文').waitFor()
    assert.ok((await lines()).includes(formattedLine), name)
    await button('查看原文').click()
    assert.deepEqual(await lines(), [raw])
  }
  await write('preview-text', 'function (')
  await text('bad.js').click()
  await button('格式美化').click()
  await preview.getByRole('alert').waitFor()
  assert.deepEqual(await lines(), ['function ('])
  await write('preview-text', 'body{color:red;}'.repeat(7000))
  await text('large.css').click()
  await preview.getByText(/仅预览前/).waitFor()
  assert.ok(await button('格式美化').isDisabled())
  assert.equal(await read('mutations'), '')
})
test('file preview reports depth and output limits separately and discards background results on switch', async () => {
  await write('listing', '81b4|10|20|./deep.json\n81b4|10|20|./wide.json\n81b4|10|20|./ok.json\n')
  await tab('文件')
  const preview = panel.locator('.device-preview')
  const deep = '['.repeat(256) + '0' + ']'.repeat(256)
  const wide = '{"id":1,"children":'.repeat(160) + '[' + '0,'.repeat(35000) + '1]' + '}'.repeat(160)
  for (const [fileName, raw, reason] of [
    ['deep.json', deep, /嵌套/],
    ['wide.json', wide, /过大/]
  ]) {
    await write('preview-text', raw)
    await text(fileName).click()
    const alert = preview.getByRole('alert')
    await alert.waitFor()
    assert.match(await alert.innerText(), reason)
    assert.doesNotMatch(await alert.innerText(), /格式有误/)
  }
  await write('preview-text', '{"ok":true}')
  await button('格式美化').click()
  await text('ok.json').click()
  await button('查看原文').waitFor()
  assert.deepEqual(await preview.locator('.cm-line').allTextContents(), ['{', '  "ok": true', '}'])
  assert.equal(await preview.getByRole('alert').count(), 0)
})
test('leaving Files while a preview loads cannot create an invisible modal', async () => {
  await tab('文件')
  await hold(() => text('A.txt').click())
  await tab('进程')
  await release()
  assert.equal(await page.locator('dialog:modal').count(), 0)
  await tab('文件')
  assert.equal(await page.locator('dialog:modal').count(), 0)
})
test('a pending preview never shows A under the newly selected B', async () => {
  await tab('文件')
  await hold(() => text('A.txt').click())
  await text('B.txt').click()
  await release()
  assert.equal(await page.locator('dialog:modal').count(), 0)
  await panel
    .locator('.device-preview')
    .getByText(/B\.txt/)
    .waitFor()
  assert.doesNotMatch(await panel.locator('.device-preview').innerText(), /A\.txt/)
})
test('late package details from a closed dialog cannot replace the new selection', async () => {
  await tab('应用')
  await text('First').click()
  await runAppAction('应用信息')
  await hold(() => dialog().getByText('查看系统详情').click())
  await page.keyboard.press('Escape')
  await text('Second').click()
  await runAppAction('应用信息')
  await release()
  await dialog().getByText('dev.b', { exact: true }).waitFor()
  await dialog().getByText('查看系统详情').click()
  await dialog()
    .getByText(/details for .*dev\.b/)
    .waitFor()
})
async function captureFixture(width = 360) {
  const png = await page.evaluate((width) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = 640
    const c = canvas.getContext('2d')
    c.fillStyle = '#e3e7ea'
    c.fillRect(0, 0, 360, 640)
    c.fillStyle = '#2564bc'
    c.fillRect(80, 280, 200, 80)
    c.fillStyle = 'white'
    c.font = '22px sans-serif'
    c.fillText('HiTools', 145, 327)
    return canvas.toDataURL().split(',')[1]
  }, width)
  await write('screen.png', Buffer.from(png, 'base64'))
  const xml =
    '<hierarchy rotation="0"><node class="android.widget.FrameLayout" bounds="[0,0][360,640]"><node class="android.widget.Button" resource-id="dev.a:id/open" text="HiTools" clickable="true" bounds="[80,280][280,360]"/><node class="android.widget.TextView" resource-id="dev.a:id/title" text="Another" bounds="[0,0][100,38]"/></node></hierarchy>'
  await write('hierarchy.xml', xml)
  return xml
}

const moreItem = (name) => page.getByRole('menuitem', { name, exact: true })
async function overviewAction(name) {
  await button('更多操作').click()
  await moreItem(name).click()
}

test('overview quick settings change and read back all six options without a second device dump', async () => {
  await text('Review Phone').waitFor()
  const quick = panel.getByRole('group', { name: '快捷设置' })
  const toggle = (name) => quick.getByRole('switch', { name, exact: true })
  const mode = quick.getByRole('combobox', { name: '深色模式' })
  const timeout = quick.getByRole('combobox', { name: '屏幕休眠时间' })
  assert.equal(await timeout.inputValue(), '45000')
  assert.equal(await mode.inputValue(), 'auto')
  for (const [name, from] of [
    ['显示触摸位置', false],
    ['显示指针位置', true],
    ['显示布局边界', false],
    ['自动旋转', true]
  ]) {
    const control = toggle(name)
    assert.equal(await control.getAttribute('aria-checked'), String(from))
    await control.click()
    await until(async () => (await control.getAttribute('aria-checked')) === String(!from))
    await control.click()
    await until(async () => (await control.getAttribute('aria-checked')) === String(from))
  }
  for (const value of ['yes', 'no']) {
    await mode.selectOption(value)
    await until(async () => (await mode.inputValue()) === value)
    const row = panel.locator('.adb-overview section > div').filter({ hasText: '深色模式' })
    assert.match(await row.innerText(), value === 'yes' ? /已开启/ : /未开启/)
  }
  await timeout.selectOption('120000')
  await until(async () => (await timeout.inputValue()) === '120000')
  const cmds = await read('mutations')
  assert.match(cmds, /settings --user 0 put system show_touches 1/)
  assert.match(cmds, /settings --user 0 put system pointer_location 0/)
  assert.match(cmds, /setprop debug\.layout true.*service call activity 1599295570/)
  assert.match(cmds, /settings --user 0 put system accelerometer_rotation 0/)
  assert.match(cmds, /cmd uimode night yes/)
  assert.match(cmds, /settings --user 0 put system screen_off_timeout 120000/)
  assert.equal((await read('commands')).match(/__HITOOLS_size__/g)?.length, 1)
  await button('刷新').click()
  await until(async () => (await timeout.inputValue()) === '120000' && (await timeout.isEnabled()))
})

test('overview quick settings reject stale sessions, user changes, shell input and ignored writes', async () => {
  await text('Review Phone').waitFor()
  const session = (await run('', 'devices')).devices.find((d) => d.serial === 'review').sessionId
  const change = (key, value, version = session + ':0') => run('review', 'quickSetting', key, value, version)
  await assert.rejects(change('pointer_location', '1', '999999:0'), /连接已变化/)
  for (const [key, value] of [
    ['show_touches', '1; id'],
    ['font_scale', '1'],
    ['night', '0'],
    ['debug.layout', '2'],
    ['screen_off_timeout', '0'],
    ['screen_off_timeout', '1e5']
  ]) {
    await assert.rejects(change(key, value))
  }
  await write('user', '10')
  await assert.rejects(change('show_touches', '1'), /用户|user mismatch/)
  assert.equal(await read('mutations'), '')
  await write('user', '0')
  const control = panel.getByRole('switch', { name: '显示触摸位置' })
  await write('ignore-change')
  await control.click()
  await panel
    .getByRole('status')
    .getByText(/未生效/)
    .waitFor()
  assert.equal(await control.getAttribute('aria-checked'), 'false')
  await rm(file('ignore-change'))
  await write('deny-setting')
  await control.click()
  await panel.getByRole('status').getByText(/权限/).waitFor()
  assert.equal(await control.getAttribute('aria-checked'), 'false')
  await rm(file('deny-setting'))
  await write('new-hardware')
  await assert.rejects(change('show_touches', '1'), /身份已变化|连接已变化/)
  assert.equal((await read('mutations')).trim().split('\n').length, 2)
})

test('overview pairs six groups and copies every field with unabridged values in display order', async () => {
  await text('Review Phone').waitFor()
  const groups = panel.locator('.adb-overview section')
  const headings = ['设备信息', '系统信息', '硬件与存储', '显示信息', '电池与网络', '开发与调试']
  assert.deepEqual(await groups.locator('h3').allTextContents(), headings)
  const bounds = await groups.evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().toJSON()))
  for (const i of [0, 2, 4]) {
    assert.equal(bounds[i].y, bounds[i + 1].y)
    assert.ok(bounds[i].right < bounds[i + 1].left)
  }
  await app.evaluate(({ clipboard, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    globalThis.restoreOverviewCopy = [clipboard.writeText, win.isFocused]
    win.isFocused = () => true
    clipboard.writeText = async (value) => {
      globalThis.copiedOverview = value
    }
  })
  try {
    const copied = () => app.evaluate(() => globalThis.copiedOverview)
    await button('复制全部设备信息').click()
    await panel.getByRole('status').getByText('已复制全部设备信息').waitFor()
    const report = await copied()
    assert.deepEqual(
      report.split('\n\n').map((block) => block.split('\n')[0]),
      headings.map((title) => '【' + title + '】')
    )
    assert.equal(
      report.split('\n').filter((line) => line.includes('：')).length,
      await groups.locator(':scope > div').count()
    )
    assert.match(report, /型号：Review Phone\n/)
    assert.match(report, /ADB 标识：review\n/)
    assert.match(report, /字体缩放：1.0/)
    assert.match(report, /系统指纹：review\/phone\/test:15\/release\/123456789:user\/release-keys/)
    assert.doesNotMatch(report, /adbUid|__HITOOLS|undefined/)
    await panel.getByTitle('复制系统指纹').click()
    await until(async () => (await copied()) === 'review/phone/test:15/release/123456789:user/release-keys')
  } finally {
    await app.evaluate(({ clipboard, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      ;[clipboard.writeText, win.isFocused] = globalThis.restoreOverviewCopy
    })
  }
})

test('overview toolbar opens the remote with all 11 buttons and retains device information', async () => {
  await text('Review Phone').waitFor()
  assert.equal(await page.getByRole('tab', { name: '屏幕', exact: true }).count(), 0)
  assert.equal(await button('媒体记录').innerText(), '')
  assert.doesNotMatch(await read('commands'), /exec-out screencap/)
  const tools = panel.locator('.overview-tools button')
  assert.deepEqual(await tools.evaluateAll((els) => els.map((el) => el.title || el.innerText)), [
    'ADB 命令行',
    '截图',
    '录屏',
    '媒体记录',
    '更多操作',
    '复制全部设备信息',
    '刷新'
  ])
  const layout = await tools.evaluateAll((buttons) =>
    buttons.slice(0, 5).map((button) => {
      const { x, y, width, height } = button.getBoundingClientRect()
      const svg = button.querySelector('svg').getBoundingClientRect()
      const frame = button.querySelector('svg rect')?.getBoundingClientRect()
      return {
        x,
        y,
        width,
        height,
        icon: [svg.x - x, svg.y - y, svg.width, svg.height],
        frame: frame && [frame.x - x, frame.y - y, frame.width, frame.height]
      }
    })
  )
  assert.ok(layout[0].frame)
  for (const [index, item] of layout.entries()) {
    assert.deepEqual(item, {
      ...layout[0],
      x: layout[0].x + index * (layout[0].width + 8),
      frame: index === 4 ? undefined : layout[0].frame
    })
  }
  await button('媒体记录').click()
  await dialog().getByText('暂无截图或录屏').waitFor()
  assert.equal(await dialog().locator('img,video').count(), 0)
  if (process.env.HITOOLS_OVERVIEW_SHOTS)
    await dialog().screenshot({ path: 'release/capture-empty.png', scale: 'css' })
  await page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'hidden' })
  assert.doesNotMatch(await read('commands'), /exec-out screencap/)
  if (process.env.HITOOLS_OVERVIEW_SHOTS)
    await panel.screenshot({ path: 'release/overview-tools.png', scale: 'css' })
  await button('更多操作').click()
  assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['端口映射', '遥控器', 'Root 模式'])
  const menu = page.getByRole('menu')
  assert.notEqual(await menu.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
  if (process.env.HITOOLS_OVERVIEW_SHOTS)
    await panel.screenshot({ path: 'release/overview-menu.png', scale: 'css' })
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  if (process.env.HITOOLS_OVERVIEW_SHOTS && (await page.getByTitle('切换到深色').count())) {
    await page.getByTitle('切换到深色').click()
    await button('更多操作').click()
    await panel.screenshot({ path: 'release/overview-menu-dark.png', scale: 'css' })
    await page.keyboard.press('Escape')
    await page.getByTitle('切换到浅色').click()
  }
  await overviewAction('遥控器')
  await dialog().waitFor()
  if (process.env.HITOOLS_OVERVIEW_SHOTS)
    await dialog().screenshot({ path: 'release/remote-pad.png', scale: 'css' })
  const codes = {
    电源: 26,
    音量减: 25,
    音量加: 24,
    上: 19,
    右: 22,
    下: 20,
    左: 21,
    确认: 23,
    主页: 3,
    返回: 4,
    最近任务: 187
  }
  for (const [name, code] of Object.entries(codes)) {
    await dialog().getByRole('button', { name, exact: true }).click()
    await until(async () => (await read('mutations')).includes('input keyevent ' + code + '\n'))
  }
  await assert.rejects(run('review', 'key', '21; echo bad'))
  await page.keyboard.press('Escape')
  const display = panel.locator('.adb-overview section').filter({ hasText: '显示' })
  const font = display.getByRole('button', { name: '字体缩放', exact: true })
  assert.equal(await font.innerText(), '1.0')
  await font.click()
  const input = dialog().getByRole('textbox')
  assert.equal(await input.inputValue(), '1.0')
  await input.fill('1.25')
  await input.press('Enter')
  await until(async () => (await read('mutations')).includes('settings put system font_scale 1.25'))
})

test('overview ports keep PC and device endpoints correct in both directions', async () => {
  await overviewAction('端口映射')
  const dlg = dialog()
  const add = dlg.getByRole('button', { name: '添加' })
  await dlg.getByLabel('本地端口').fill('tcp:8080')
  await dlg.getByLabel('远程端口').fill('65536')
  assert.ok(await add.isDisabled())
  await dlg.getByLabel('远程端口').fill('9090')
  for (const mode of ['forward', 'reverse']) {
    await dlg.getByLabel('映射方向').selectOption(mode)
    await add.click()
    const row = dlg.locator('.luna-data-grid-node')
    await row.first().waitFor()
    assert.deepEqual(await row.locator('td').allInnerTexts(), ['tcp:8080', 'tcp:9090'])
    if (process.env.HITOOLS_OVERVIEW_SHOTS)
      await dlg.screenshot({ path: 'release/ports-dialog.png', scale: 'css' })
    await dlg.getByTitle('刷新映射').click()
    await row.first().click()
    await dlg.getByTitle('移除映射').click()
    await dlg.getByText('暂无映射').waitFor()
  }
  const cmds = await read('commands')
  assert.match(cmds, /forward --no-rebind tcp:8080 tcp:9090/)
  assert.match(cmds, /reverse --no-rebind tcp:9090 tcp:8080/)
  assert.match(cmds, /forward --remove tcp:8080/)
  assert.match(cmds, /reverse --remove tcp:9090/)
})

test('overview menu handles root refusal and verifies uid after confirmation', async () => {
  await text('Review Phone').waitFor()
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 })
  })
  try {
    assert.equal(await run('review', 'rootMode'), '')
    assert.equal(await run('review', 'restartAdb'), '')
    assert.doesNotMatch(await read('commands'), /^(root|kill-server|start-server)$/m)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
    })
  }
  await write('no-root')
  await overviewAction('Root 模式')
  await page.getByText(/此设备不支持 ADB Root 模式/).waitFor()
  await rm(file('no-root'))
  await overviewAction('Root 模式')
  await text('Review Phone').waitFor()
  await button('更多操作').click()
  assert.ok(await moreItem('Root 模式已开启').isDisabled())
  await page.keyboard.press('Escape')
  await page.getByLabel('选择设备').selectOption('192.168.0.2:5555')
  await page.getByTitle('ADB 命令行').waitFor()
  assert.equal(await page.getByTitle('重启 ADB 服务').count(), 0)
})

test(
  'overview CLI uses the configured directory as a single Terminal argument',
  { skip: process.platform !== 'darwin' },
  async () => {
    await app.evaluate(() => {
      const cp = process.getBuiltinModule('node:child_process')
      const EventEmitter = process.getBuiltinModule('node:events').EventEmitter
      globalThis.originalSpawn = cp.spawn
      cp.spawn = (exe, args, options) => {
        if (exe !== '/usr/bin/open') return globalThis.originalSpawn(exe, args, options)
        globalThis.terminalArgs = { args, cwd: options.cwd }
        const child = new EventEmitter()
        setImmediate(() => child.emit('exit', 0))
        return child
      }
    })
    try {
      await button('ADB 命令行').click()
      await page.getByText(/已打开 ADB 所在目录的终端/).waitFor()
      assert.deepEqual(await app.evaluate(() => globalThis.terminalArgs), {
        args: ['-a', 'Terminal', dir],
        cwd: dir
      })
    } finally {
      await app.evaluate(() => {
        process.getBuiltinModule('node:child_process').spawn = globalThis.originalSpawn
        delete globalThis.originalSpawn
        delete globalThis.terminalArgs
      })
    }
  }
)

async function openManager() {
  const next = app.waitForEvent('window', { timeout: 6000 })
  await page.getByRole('button', { name: '设备连接' }).click()
  const manager = await next
  manager.setDefaultTimeout(6000)
  manager.on('pageerror', (err) => console.error(err.message))
  await manager.getByText('Review Phone', { exact: true }).first().waitFor()
  assert.equal(await manager.title(), '设备连接')
  return manager
}

test('device manager briefly reports only successful manual refreshes', async () => {
  const mgr = await openManager()
  const refresh = mgr.getByTitle('刷新', { exact: true })
  const status = mgr.getByRole('status')
  try {
    const hint = await status.innerText()
    assert.match(hint, /单击预览屏幕/)
    await write('scan-error')
    await refresh.click()
    await mgr.getByText('未连接设备', { exact: true }).waitFor()
    assert.doesNotMatch(await status.innerText(), /已刷新/)
    await rm(file('scan-error'))
    await run('', 'devices')
    await mgr.getByText('review', { exact: true }).waitFor()
    assert.equal(await status.innerText(), hint)

    await refresh.click()
    await mgr.getByText('已刷新', { exact: true }).waitFor({ timeout: 2500 })
    await until(async () => (await status.innerText()) === hint)
  } finally {
    await mgr.close()
  }
})

test('device manager confirms an ADB restart with no devices and refreshes after success', async () => {
  const mgr = await openManager()
  const restart = mgr.getByRole('button', { name: '重启 ADB', exact: true })
  try {
    await write('scan-error')
    await assert.rejects(run('', 'devices'))
    await mgr.getByText('未连接设备', { exact: true }).waitFor()
    assert.ok(await restart.isEnabled())
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = () => new Promise((resolve) => (globalThis.answerRestart = resolve))
    })
    try {
      await restart.click()
      await until(() => app.evaluate(() => !!globalThis.answerRestart))
      assert.ok(await restart.isDisabled())
      await mgr.getByText('正在执行…', { exact: true }).waitFor()
    } finally {
      await app.evaluate(({ dialog }) => {
        globalThis.answerRestart?.({ response: 1 })
        delete globalThis.answerRestart
        dialog.showMessageBox = async () => ({ response: 0 })
      })
    }
    await until(() => restart.isEnabled())
    assert.doesNotMatch(await read('commands'), /^(kill-server|start-server)$/m)

    await rm(file('scan-error'))
    await restart.click()
    await mgr.getByText('review', { exact: true }).waitFor({ timeout: 2500 })
    await mgr.getByText('本机 ADB 服务已重启', { exact: true }).waitFor()
    assert.deepEqual((await read('commands')).match(/^(kill-server|start-server)$/gm), [
      'kill-server',
      'start-server'
    ])
  } finally {
    await mgr.close()
  }
})

test('device manager previews, filters and switches without tearing down the main ADB session', async () => {
  await captureFixture()
  if (await page.getByTitle('切换到深色').count()) await page.getByTitle('切换到深色').click()
  const mgr = await openManager()
  try {
    await mgr.locator('.manager-shell[data-theme="dark"]').waitFor()
    const table = mgr.locator('tr.luna-data-grid-node')
    const usb = mgr.getByText('review', { exact: true })
    await mgr.getByText('Android 15 (API 35)', { exact: true }).waitFor()
    await mgr.getByPlaceholder('过滤').fill('TEST01')
    await until(async () => (await table.count()) === 1)
    await mgr.getByPlaceholder('过滤').clear()
    await usb.click()
    await mgr.locator('.manager-preview img').waitFor()
    assert.equal(await mgr.getByTitle('无线模式').isEnabled(), true)
    if (process.env.HITOOLS_MANAGER_SHOT)
      await mgr.screenshot({ path: process.env.HITOOLS_MANAGER_SHOT, scale: 'css' })
    await mgr.getByText('192.168.0.2:5555', { exact: true }).click()
    await mgr.getByText('设备离线').waitFor()
    assert.equal(await mgr.getByLabel('IP 地址', { exact: true }).inputValue(), '192.168.0.2')
    assert.equal(await mgr.getByLabel('端口', { exact: true }).inputValue(), '5555')
    assert.equal(await mgr.locator('.manager-preview img').count(), 0)
    await assert.rejects(mgr.evaluate(() => window.desktop.adb.run('review', 'key', '3')))
    await page.getByLabel('选择设备').selectOption('192.168.0.2:5555')
    await usb.dblclick()
    await until(async () => (await page.getByLabel('选择设备').inputValue()) === 'review')
    await page.getByRole('button', { name: '设备连接' }).click()
    assert.equal(app.windows().length, 2)
  } finally {
    await mgr.close()
  }
  assert.equal(await run('review', 'appUser'), '0')
})

async function pairingQr(win) {
  const canvas = win.getByRole('img', { name: '无线调试配对二维码' })
  await canvas.waitFor()
  const { pixels, size } = await canvas.evaluate((c) => {
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    return { size: c.width, pixels: Array.from(data.filter((_, i) => i % 4 === 0)) }
  })
  const code = decodeQr(Uint8ClampedArray.from(pixels), size).text
  const match = /^WIFI:T:ADB;S:(studio-[\w-]+);P:([\w-]+);;$/.exec(code)
  assert.ok(match)
  return { name: match[1], secret: match[2] }
}

test('wireless pairing uses one fixed-size dialog and stops QR discovery while editing a code', async () => {
  const mgr = await openManager()
  try {
    await app.evaluate(({ BrowserWindow }) => {
      const manager = BrowserWindow.getAllWindows().find((win) => win.getTitle() === '设备连接')
      manager.setSize(...manager.getMinimumSize())
    })
    const toolbar = mgr.locator('.device-toolbar')
    assert.equal(await toolbar.getByRole('button', { name: /配对/ }).count(), 1)
    await mgr.getByLabel('IP 地址', { exact: true }).fill('192.168.0.1')
    await toolbar.getByRole('button', { name: '无线配对', exact: true }).click()
    const modal = mgr.getByRole('dialog', { name: '无线配对' })
    const qr = modal.getByRole('tab', { name: '扫码配对' })
    const manual = modal.getByRole('tab', { name: '配对码配对' })
    const first = await pairingQr(mgr)
    assert.equal(await qr.getAttribute('aria-selected'), 'true')
    const bounds = await modal.boundingBox()
    const fits = () =>
      modal.evaluate((el) => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)
    assert.ok(await fits())
    await manual.click()
    assert.ok(await fits())
    const activeColor = (tab) => tab.evaluate((el) => getComputedStyle(el).backgroundColor)
    await manual.hover()
    await delay(180)
    const hovered = await activeColor(manual)
    await mgr.mouse.move(5, 5)
    await delay(180)
    assert.equal(await activeColor(manual), hovered)
    assert.deepEqual(await modal.boundingBox(), bounds)
    assert.equal(await modal.locator('canvas').count(), 0)
    await write('qr-name', first.name)
    const ip = modal.getByLabel('配对 IP 地址')
    const port = modal.getByLabel('配对端口')
    const pin = modal.getByLabel('六位配对码')
    assert.equal(await ip.inputValue(), '192.168.0.1')
    await ip.fill('192.168.0.3')
    await port.fill('40801')
    await pin.fill('012345')
    const calls = async () => ((await read('commands')).match(/^mdns services$/gm) || []).length
    const before = await calls()
    await delay(1150)
    assert.equal(await calls(), before)
    assert.doesNotMatch(await read('commands'), /^pair /m)
    await qr.click()
    const next = await pairingQr(mgr)
    assert.notEqual(first.name, next.name)
    assert.notEqual(first.secret, next.secret)
    assert.deepEqual(await modal.boundingBox(), bounds)
    await qr.press('ArrowRight')
    assert.equal(await manual.getAttribute('aria-selected'), 'true')
    assert.equal(await ip.inputValue(), '192.168.0.3')
    assert.equal(await port.inputValue(), '40801')
    assert.equal(await pin.inputValue(), '')
    await pin.fill('654321')
    await modal.getByRole('button', { name: '开始配对' }).click()
    await modal.getByRole('alert').waitFor()
    assert.deepEqual(await modal.boundingBox(), bounds)
    assert.equal(await pin.inputValue(), '')
    await pin.fill('123456')
    await modal.getByRole('button', { name: '开始配对' }).click()
    await modal.waitFor({ state: 'hidden' })
    await mgr.getByText(/配对成功，请使用/).waitFor()
    await toolbar.getByRole('button', { name: '无线配对', exact: true }).click()
    await pairingQr(mgr)
    assert.equal(await qr.getAttribute('aria-selected'), 'true')
  } finally {
    await mgr.close()
  }
})

test('QR pairing refreshes the code, pairs with stdin and refreshes the online device without switching', async () => {
  const mgr = await openManager()
  try {
    await mgr.getByRole('button', { name: '无线配对', exact: true }).click()
    const old = await pairingQr(mgr)
    await mgr.getByRole('button', { name: '刷新二维码' }).click()
    const fresh = await pairingQr(mgr)
    assert.notEqual(old.name, fresh.name)
    assert.notEqual(old.secret, fresh.secret)
    await write('qr-name', old.name)
    await delay(1150)
    assert.doesNotMatch(await read('commands'), /^pair /m)
    await write('qr-secret', fresh.secret)
    await write('qr-name', fresh.name)
    await mgr.getByText('192.168.0.3:5555', { exact: true }).waitFor()
    await mgr.getByText(/已配对并连接/).waitFor()
    const commands = await read('commands')
    assert.match(commands, /pair 192\.168\.0\.3:40801\n/)
    assert.match(commands, /connect 192\.168\.0\.3:5555\n/)
    assert.ok(!commands.includes(fresh.secret))
    assert.equal(await page.getByLabel('选择设备').inputValue(), 'review')
  } finally {
    await mgr.close()
  }
})
test('QR pairing on the offline page stops discovery after closing and supports switching to a pairing code', async () => {
  await page.getByLabel('选择设备').selectOption('192.168.0.2:5555')
  const scan = page.getByRole('button', { name: '无线配对', exact: true })
  await scan.click()
  const old = await pairingQr(page)
  await until(async () => (await read('commands')).includes('mdns services'))
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await write('qr-name', old.name)
  await delay(1200)
  assert.doesNotMatch(await read('commands'), /^pair /m)
  await scan.click()
  await pairingQr(page)
  const modal = page.getByRole('dialog', { name: '无线配对' })
  await modal.getByRole('tab', { name: '配对码配对' }).click()
  await modal.getByLabel('配对 IP 地址').fill('192.168.0.3')
  await modal.getByLabel('配对端口').fill('40801')
  await modal.getByLabel('六位配对码').fill('123456')
  await modal.getByRole('button', { name: '开始配对' }).click()
  await modal.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '无线连接', exact: true }).click()
  const connect = page.getByRole('dialog', { name: '无线连接' })
  assert.equal(await connect.getByLabel('IP 地址和端口').inputValue(), '192.168.0.3:')
  assert.equal(await connect.getByLabel(/配对码/).count(), 0)
  await page.keyboard.press('Escape')
})

test('QR pairing recovers from unavailable mDNS and releases the session on manager close', async () => {
  await write('no-mdns')
  const mgr = await openManager()
  try {
    await mgr.getByRole('button', { name: '无线配对', exact: true }).click()
    await mgr.getByRole('alert').filter({ hasText: 'mDNS' }).waitFor()
    assert.equal(await mgr.getByRole('img', { name: '无线调试配对二维码' }).count(), 0)
    await rm(file('no-mdns'))
    await mgr.getByRole('button', { name: '刷新二维码' }).click()
    const old = await pairingQr(mgr)
    await mgr.close()
    await write('qr-name', old.name)
    await page.getByLabel('选择设备').selectOption('192.168.0.2:5555')
    await page.getByRole('button', { name: '无线配对', exact: true }).click()
    await pairingQr(page)
    await delay(1100)
    assert.doesNotMatch(await read('commands'), /^pair /m)
    await page.keyboard.press('Escape')
  } finally {
    if (!mgr.isClosed()) await mgr.close()
  }
})

test('device manager pairs with stdin, enables wireless on a mock USB device and remembers disconnected devices', async () => {
  await captureFixture()
  let mgr = await openManager()
  const address = '192.168.0.3:5555'
  const wifi = () => mgr.getByText(address, { exact: true })
  try {
    await mgr.getByRole('button', { name: '无线配对', exact: true }).click()
    const modal = mgr.getByRole('dialog', { name: '无线配对' })
    await modal.getByRole('tab', { name: '配对码配对' }).click()
    await modal.getByLabel('配对 IP 地址').fill('192.168.0.3')
    await modal.getByLabel('配对端口').fill('40801')
    const pair = modal.getByRole('button', { name: '开始配对', exact: true })
    assert.ok(await pair.isDisabled())
    await modal.getByLabel('六位配对码').fill('123456')
    await pair.click()
    await modal.waitFor({ state: 'hidden' })
    assert.match(await read('commands'), /pair 192.168.0.3:40801\n/)
    assert.doesNotMatch(await read('commands'), /123456/)
    await mgr.getByText('review', { exact: true }).click()
    await mgr.getByTitle('无线模式').click()
    await wifi().waitFor()
    assert.match(await read('commands'), /tcpip 5555/)
    assert.ok(await mgr.getByTitle('无线模式').isDisabled())
    await wifi().click()
    await mgr.getByTitle('断开连接').click()
    await mgr.getByText('设备离线').waitFor()
    await mgr.close()
    mgr = await openManager()
    await wifi().click()
    assert.equal(await mgr.getByLabel('IP 地址', { exact: true }).inputValue(), '192.168.0.3')
    await mgr.getByRole('button', { name: '连接', exact: true }).click()
    await mgr.getByTitle('断开连接').click()
    await mgr.getByTitle('删除离线记录').click()
    await wifi().waitFor({ state: 'hidden' })
    assert.equal((await read('commands')).match(/^connect 192.168.0.3:5555/gm).length, 2)
  } finally {
    if (!mgr.isClosed()) await mgr.close()
  }
})

async function inspectorPanes() {
  await tab('布局')
  await panel.locator('.inspect-xml').waitFor()
  const panes = await Promise.all(
    ['.capture-view', '.inspect-tree', '.inspect-attrs'].map((selector) =>
      panel.locator(selector).boundingBox()
    )
  )
  const [screen, tree, attrs] = panes
  assert.ok(screen.x < tree.x && tree.x < attrs.x)
  return panes
}

function panePercentages(panes) {
  const total = panes.reduce((sum, pane) => sum + pane.width, 0)
  return panes.map((pane) => Math.round((100 * pane.width) / total))
}

test('layout inspector shows the screenshot first and restores both dragged dividers after reload', async () => {
  await captureFixture()
  await page.evaluate(() =>
    localStorage.setItem('adb.layout.options', JSON.stringify({ weights: [30, 70, 30] }))
  )
  const panes = await inspectorPanes()
  assert.deepEqual(panePercentages(panes), [35, 40, 25])
  const [screen, tree, attrs] = panes

  for (const [pane, delta] of [
    [tree, 36],
    [attrs, -24]
  ]) {
    await page.mouse.move(pane.x, pane.y + 80)
    await page.mouse.down()
    await page.mouse.move(pane.x + delta, pane.y + 80, { steps: 4 })
    await page.mouse.up()
  }
  const checkWidths = ([left, middle, right]) => {
    assert.ok(Math.abs(left.width - screen.width - 36) < 2)
    assert.ok(Math.abs(middle.width - tree.width + 60) < 2)
    assert.ok(Math.abs(right.width - attrs.width - 24) < 2)
  }
  checkWidths(await inspectorPanes())
  await page.reload()
  await nav('设备管理')
  await page.getByLabel('选择设备').selectOption('review')
  checkWidths(await inspectorPanes())
})

test('layout inspector keeps custom widths attached to their panels when upgrading', async () => {
  await captureFixture()
  await page.evaluate(() =>
    localStorage.setItem('adb.layout.options', JSON.stringify({ weights: [30, 45, 25], border: false }))
  )
  assert.deepEqual(panePercentages(await inspectorPanes()), [45, 30, 25])
  assert.equal(await panel.getByLabel('显示边框').isChecked(), false)
})

test('layout text style uses raw pixels, reports estimates and skips non-text selections', async () => {
  await captureFixture()
  await inspectorPanes()
  await panel.getByRole('treeitem').filter({ hasText: 'FrameLayout' }).click()
  assert.equal(await button('文字样式').count(), 0)
  assert.doesNotMatch(await read('commands'), /Layout style /)
  await panel.locator('canvas.luna-image-viewer-image').click()
  await button('文字样式').waitFor({ timeout: 1500 })
  await button('复制文字颜色').waitFor()
  assert.equal(await button('复制文字颜色').getAttribute('title'), '#FFFFFF')
  assert.equal(await button('复制背景颜色').getAttribute('title'), '#2564BC')
  const size = parseFloat(await button('复制文字大小').getAttribute('title'))
  assert.ok(size >= 18 && size <= 26)
  assert.equal(await panel.locator('.inspect-style').getByText('估算', { exact: true }).count(), 3)
  await button('文字样式').click()
  await button('复制文字颜色').waitFor({ state: 'hidden' })
  await button('文字样式').click()
  await panel.getByRole('treeitem').filter({ hasText: 'Another' }).click()
  await button('复制背景颜色').waitFor()
  assert.equal(await button('复制背景颜色').getAttribute('title'), '#E3E7EA')
  assert.equal(await button('复制文字颜色').count(), 0)
  assert.equal(await button('复制文字大小').count(), 0)
})

test('layout text style matches the Android node, prefers native values and caches the selection', async () => {
  const xml = await captureFixture()
  await write(
    'hierarchy.xml',
    xml.replace('class="android.widget.Button"', 'index="3" class="android.widget.Button"')
  )
  await write(
    'text-style',
    JSON.stringify({
      type: 'android.widget.Button',
      id: 'dev.a:id/open',
      pkg: '',
      text: 'HiTools',
      bounds: '[80,280][280,360]',
      px: 32,
      sp: 16,
      textColor: '#FAFAFA',
      backgroundColor: '#012345'
    })
  )
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  await canvas.click()
  await text('16 sp / 32 px').waitFor({ timeout: 1800 })
  assert.equal(await button('复制文字颜色').getAttribute('title'), '#FAFAFA')
  assert.equal(await button('复制背景颜色').getAttribute('title'), '#012345')
  assert.equal(await panel.locator('.inspect-style').getByText('系统', { exact: true }).count(), 3)
  await panel.getByRole('treeitem').filter({ hasText: 'FrameLayout' }).click()
  await canvas.click()
  await text('16 sp / 32 px').waitFor()
  await delay(320)
  assert.equal((await read('commands')).match(/Layout style 0[.]3 /g)?.length, 1)
  await write(
    'text-style',
    JSON.stringify({
      type: 'android.widget.Button',
      id: 'dev.a:id/open',
      pkg: '',
      text: 'Other',
      bounds: '[80,280][280,360]',
      px: 100
    })
  )
  await button('刷新布局').click()
  await until(async () => (await read('commands')).match(/Layout style /g)?.length === 2)
  await until(
    async () => (await panel.locator('.inspect-style').getByText('估算', { exact: true }).count()) === 3
  )
  assert.equal(await button('复制背景颜色').getAttribute('title'), '#2564BC')
})

test('layout text style skips password fields and rejects nonnumeric device paths', async () => {
  const xml = await captureFixture()
  await write('hierarchy.xml', xml.replace('text="HiTools"', 'text="HiTools" index="0" password="true"'))
  await inspectorPanes()
  await panel.locator('canvas.luna-image-viewer-image').click()
  await text('200 × 80').waitFor()
  assert.equal(await button('文字样式').count(), 0)
  await assert.rejects(run('review', 'textStyle', '0.not-an-index'), /无效的组件路径/)
  assert.doesNotMatch(await read('commands'), /Layout style /)
})

test('layout color samples and magnifier read the original screenshot under a selected widget', async () => {
  await captureFixture()
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  await canvas.click()
  await text('200 × 80').waitFor()
  await button('取色器').click()
  await canvas.click({ position: { x: 100, y: 260 } })
  await until(async () => (await panel.getByTitle('复制 HEX').innerText()) === '#2564BC')
  await text('rgb(37, 100, 188)').waitFor()
  await button('放大镜').click()
  await canvas.hover()
  await page.getByLabel('像素放大镜').waitFor()
  await button('向右旋转').click()
  await page.waitForTimeout(400)
  await canvas.hover()
  await until(async () => /X 1(79|80).*Y 3(19|20)/.test(await panel.getByLabel('截图坐标').innerText()))
  assert.equal((await read('commands')).match(/exec-out screencap/g)?.length, 1)
})

test('layout navigator jumps and drags the visible area without changing selection or capturing again', async () => {
  await captureFixture(720)
  const [pane] = await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const nav = panel.getByRole('button', { name: '截图缩略图导航' })
  const frame = nav.locator('.inspect-viewport')
  await panel.getByRole('treeitem').filter({ hasText: 'HiTools' }).click()
  assert.equal(await nav.count(), 0)
  await panel.getByTitle('实际大小').click()
  await nav.waitFor({ timeout: 1800 })
  await page.waitForTimeout(400)
  const bounds = await nav.boundingBox()
  assert.ok(bounds.x > pane.x + pane.width / 2 && bounds.y > pane.y + pane.height / 2)
  const thumb = nav.locator('canvas')
  const map = await thumb.boundingBox()
  const before = await frame.boundingBox()
  assert.ok(Math.abs(before.width / map.width - pane.width / 720) < 0.02)
  await page.mouse.click(map.x + map.width - 3, map.y + map.height / 2)
  await until(async () => {
    const r = await canvas.boundingBox()
    return Math.abs(r.x + r.width - pane.x - pane.width) < 2
  })
  await page.keyboard.press('ArrowLeft')
  await until(async () => (await canvas.boundingBox()).x > pane.x + pane.width - 720 + 50)
  await page.keyboard.press('Enter')
  await until(async () => Math.abs((await canvas.boundingBox()).x + 360 - pane.x - pane.width / 2) < 2)
  await page.waitForTimeout(350)
  const visible = await frame.boundingBox()
  const from = visible.x + visible.width / 2
  const y = visible.y + visible.height / 2
  await page.mouse.move(from, y)
  await page.mouse.down()
  await page.mouse.move(map.x - 16, y, { steps: 5 })
  await page.mouse.up()
  await until(async () => Math.abs((await canvas.boundingBox()).x - pane.x) < 2)
  await text('200 × 80').waitFor()
  await button('放大').click()
  await page.waitForTimeout(400)
  const zoomed = await canvas.boundingBox()
  assert.ok(Math.abs(zoomed.x + zoomed.width / 2 - pane.x - 360) < 2)
  await button('重置').click()
  await nav.waitFor({ state: 'hidden' })
  assert.equal((await read('commands')).match(/exec-out screencap/g)?.length, 1)
})

test('layout navigator follows rotation, space panning and pane resize', async () => {
  await captureFixture()
  const [pane, tree] = await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const nav = panel.getByRole('button', { name: '截图缩略图导航' })
  await button('向右旋转').click()
  await nav.waitFor({ timeout: 1800 })
  await page.waitForTimeout(420)
  const map = await nav.locator('canvas').boundingBox()
  assert.ok(Math.abs(map.width / map.height - 640 / 360) < 0.04)
  const frame = nav.locator('.inspect-viewport')
  const before = await frame.boundingBox()
  await canvas.hover()
  await page.keyboard.down('Space')
  await page.mouse.down()
  await page.mouse.move(pane.x + pane.width / 2 + 45, pane.y + pane.height / 2, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.up('Space')
  await until(async () => (await frame.boundingBox()).x < before.x - 4)
  await page.mouse.click(map.x + 2, map.y + map.height / 2)
  await until(async () => Math.abs((await canvas.boundingBox()).x - pane.x) < 2)
  await page.mouse.move(tree.x, tree.y + 80)
  await page.mouse.down()
  await page.mouse.move(tree.x + 35, tree.y + 80, { steps: 4 })
  await page.mouse.up()
  await nav.waitFor({ state: 'hidden' })
})

test('layout cursors distinguish tools, keep their hotspots on click and restore after panning', async () => {
  await captureFixture()
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const cursor = () => canvas.evaluate((el) => getComputedStyle(el).cursor)
  const icons = new Set()
  for (const [tool, x, y] of [[null], ['取色器', 4, 27], ['放大镜', 11, 11], ['测量间距', 9, 9]]) {
    if (tool) await button(tool).click()
    await canvas.hover()
    const normal = await cursor()
    if (!tool) assert.equal(normal, 'default')
    else {
      const icon = await canvas.evaluate(async (el) => {
        const url = getComputedStyle(el).cursor.match(/^url\("(.+?)"\)/)?.[1]
        if (!url) return null
        const img = new Image()
        img.src = url
        await img.decode()
        return { url, width: img.naturalWidth, height: img.naturalHeight }
      })
      assert.ok(icon && icon.width > x && icon.height > y)
      assert.ok(normal.includes(') ' + x + ' ' + y + ','))
      icons.add(icon.url)
    }
    const box = await canvas.boundingBox()
    await page.keyboard.down('Space')
    assert.equal(await cursor(), 'grab')
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 + 8, { steps: 3 })
    assert.equal(await cursor(), 'grabbing')
    await page.mouse.up()
    await page.keyboard.up('Space')
    assert.equal(await cursor(), normal)
    assert.ok((await canvas.boundingBox()).x > box.x + 8)
    assert.equal(await panel.locator('.inspect-locked').count(), 0)
    assert.equal(await panel.getByLabel('测量标注').count(), 0)
  }
  assert.equal(icons.size, 3)
  const measure = await cursor()
  const pane = await panel.locator('.capture-view').boundingBox()
  await canvas.hover()
  await page.keyboard.down('Space')
  await page.mouse.down()
  await page.keyboard.up('Space')
  await page.mouse.move(pane.x + pane.width + 25, pane.y + pane.height / 2, { steps: 5 })
  await page.mouse.up()
  assert.equal(await cursor(), measure)
  await page.keyboard.press('Escape')
  assert.equal(await cursor(), 'default')
})

test('layout ordinary selection commits the hovered widget on press even if the pointer moves away', async () => {
  const xml = await captureFixture()
  await write(
    'hierarchy.xml',
    xml.replace(
      'bounds="[80,280][280,360]"/>',
      'bounds="[80,280][280,360]"><node class="Label" text="Inner" bounds="[140,300][220,340]"/></node>'
    )
  )
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const box = await canvas.boundingBox()
  await canvas.click({ position: { x: 10, y: 10 } })
  const hover = panel.getByLabel('待选组件')
  const x = Math.round(box.x + (box.width * 217) / 360)
  const y = Math.round(box.y + box.height / 2)
  await page.mouse.move(x, y)
  await hover.waitFor({ timeout: 1500 })
  assert.ok(Math.abs((await hover.boundingBox()).width - (box.width * 80) / 360) < 2)
  assert.equal(await panel.locator('.inspect-class').innerText(), 'android.widget.TextView')
  await page.mouse.down()
  await text('80 × 40').waitFor({ timeout: 1000 })
  await page.mouse.move(x + 30, y)
  await page.mouse.up()
  await text('80 × 40').waitFor()
  assert.equal(await panel.locator('.inspect-class').innerText(), 'Label')
  assert.deepEqual(await canvas.boundingBox(), box)
  await button('取色器').click()
  await canvas.hover()
  assert.equal(await hover.count(), 0)
})

test('layout selects a scaled phone control even when the pointer moves within it before release', async () => {
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1440
    canvas.height = 3120
    return canvas.toDataURL().split(',')[1]
  })
  await write('screen.png', Buffer.from(png, 'base64'))
  await write(
    'hierarchy.xml',
    '<hierarchy><node class="FrameLayout" bounds="[0,0][1440,3120]"><node class="ImageView" bounds="[191,196][1248,1211]"/><node class="TextView" bounds="[98,1452][1342,1634]"/></node></hierarchy>'
  )
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const box = await canvas.boundingBox()
  const x = box.x + box.width / 2
  await page.mouse.click(x, box.y + (box.height * 700) / 3120)
  await text('1057 × 1015').waitFor()
  const y = box.y + (box.height * 1543) / 3120
  await page.mouse.move(x, y)
  await panel.getByLabel('待选组件').waitFor()
  await page.mouse.down()
  await page.mouse.move(x + 11, y, { steps: 4 })
  await page.mouse.up()
  assert.equal(await panel.locator('.inspect-class').innerText(), 'TextView')
  assert.deepEqual(await canvas.boundingBox(), box)
})

test('layout measurement never pans or cancels the pressed target on unmodified left drag', async () => {
  await captureFixture()
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const box = await canvas.boundingBox()
  await canvas.click()
  await button('测量间距').click()
  // Press just inside the TextView and release on the surrounding FrameLayout.
  const x = Math.round(box.x + (box.width * 96) / 360)
  const y = Math.round(box.y + (box.height * 20) / 640)
  for (const back of [false, true]) {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 17, y, { steps: 4 })
    assert.deepEqual(await canvas.boundingBox(), box)
    if (back) await page.mouse.move(x, y)
    await page.mouse.up()
    assert.deepEqual(await canvas.boundingBox(), box)
    await text('垂直 242 px').waitFor()
    await canvas.click()
    assert.match(await panel.getByLabel('间距测量结果').innerText(), /请选择第二个组件/)
  }
  await page.mouse.move(x, y)
  await page.keyboard.down('Space')
  await page.mouse.down()
  await page.mouse.move(x + 9, y)
  await page.mouse.up()
  await page.keyboard.up('Space')
  assert.ok(Math.abs((await canvas.boundingBox()).x - box.x - 9) < 1)
  assert.match(await panel.getByLabel('间距测量结果').innerText(), /请选择第二个组件/)
})

test('layout measurement hover previews the candidate without changing the confirmed result', async () => {
  await captureFixture()
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const hover = panel.getByLabel('测量候选组件')
  const box = await canvas.boundingBox()
  await button('测量间距').click()
  await canvas.hover()
  await hover.waitFor({ timeout: 1500 })
  assert.ok(Math.abs((await hover.boundingBox()).width - (box.width * 200) / 360) < 2)
  await canvas.click()
  await canvas.hover({ position: { x: 10, y: 10 } })
  await hover.waitFor()
  const candidate = await hover.boundingBox()
  assert.ok(Math.abs(candidate.width - (box.width * 100) / 360) < 2)
  assert.ok(Math.abs(candidate.height - (box.height * 38) / 640) < 2)
  assert.match(await panel.getByLabel('间距测量结果').innerText(), /请选择第二个组件/)
  await page.mouse.click(box.x + 10, box.y + 10)
  await text('垂直 242 px').waitFor()
  await canvas.hover({ position: { x: 120, y: 100 } })
  await hover.waitFor()
  assert.ok(Math.abs((await hover.boundingBox()).width - box.width) < 2)
  await text('垂直 242 px').waitFor()
  await page.mouse.move(0, 0)
  await hover.waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await hover.waitFor({ state: 'detached' })
})

test('layout measurement hover tracks a zoom or rotation finishing under the pointer', async () => {
  await captureFixture()
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const hover = panel.getByLabel('测量候选组件')
  const box = await canvas.boundingBox()
  await button('测量间距').click()
  for (const action of ['放大', '向右旋转']) {
    await button(action).click()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(400)
    const image = await canvas.boundingBox()
    const outline = await hover.boundingBox()
    const rotated = action === '向右旋转'
    assert.ok(outline)
    assert.ok(Math.abs(outline.width - image.width * (rotated ? 80 / 640 : 200 / 360)) < 2)
    assert.ok(Math.abs(outline.height - image.height * (rotated ? 200 / 360 : 80 / 640)) < 2)
  }
})

test('layout measurement labels follow the anchor and lines through zoom and rotation', async () => {
  await captureFixture()
  await write('display', 'Physical density: 320')
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const labels = panel.getByLabel('测量标注')
  await canvas.click()
  await button('测量间距').click()
  const size = labels.getByText('200 × 80 px', { exact: true })
  await size.waitFor({ timeout: 2500 })
  const box = await canvas.boundingBox()
  const tag = await size.boundingBox()
  assert.ok(Math.abs(tag.x + tag.width / 2 - box.x - box.width / 2) < 2)
  assert.ok(Math.abs(tag.y + tag.height + 4 - box.y - (box.height * 280) / 640) < 2)
  await panel.getByRole('treeitem').filter({ hasText: 'Another' }).click()
  assert.deepEqual((await labels.locator('span').allTextContents()).sort(), ['200 × 80 px', '242 px'])
  await panel.getByRole('treeitem').filter({ hasText: 'FrameLayout' }).click()
  await panel.getByLabel('长度单位').selectOption('dp')
  const checkLabels = async () => {
    const items = labels.locator('span')
    assert.deepEqual((await items.allTextContents()).sort(), [
      '100 × 40 dp',
      '140 dp',
      '140 dp',
      '40 dp',
      '40 dp'
    ])
    assert.equal(await labels.locator('span:visible').count(), 5)
    const rects = await items.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))
    for (const [i, a] of rects.entries()) {
      assert.equal(a.height, tag.height)
      for (const b of rects.slice(i + 1)) {
        assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)
      }
    }
  }
  await checkLabels()
  await button('向右旋转').click()
  await page.waitForTimeout(400)
  await checkLabels()
  const rotated = await canvas.boundingBox()
  const rotatedSize = await labels.getByText('100 × 40 dp').boundingBox()
  assert.ok(Math.abs(rotatedSize.y + rotatedSize.height + 4 - rotated.y - (rotated.height * 80) / 360) < 2)
  await button('放大').click()
  await page.waitForTimeout(400)
  await checkLabels()
  await page.keyboard.press('Escape')
  await labels.waitFor({ state: 'detached' })
})

test('layout uses override density for dimensions and measures component edges in both units', async () => {
  const xml = await captureFixture()
  await write(
    'display',
    'Display: mDisplayId=0\n cur=360x640\n mRotation=0\nPhysical density: 480\nOverride density: 320\n'
  )
  await write('hierarchy.xml', xml.replace('[0,0][100,38]', '[0,0][60,38]'))
  await inspectorPanes()
  await panel.locator('canvas.luna-image-viewer-image').click()
  await button('测量间距').click()
  await panel.getByRole('treeitem').filter({ hasText: 'Another' }).click()
  await text('水平 20 px').waitFor()
  await text('垂直 242 px').waitFor()
  await panel.getByLabel('测量标注').getByText('20 px', { exact: true }).waitFor()
  await panel.getByLabel('长度单位').selectOption('dp')
  await text('水平 10 dp').waitFor()
  await text('垂直 121 dp').waitFor()
  await text('30 × 19 dp').waitFor()
  await button('生成定位代码').click()
  await page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'hidden' })
  await text('水平 10 dp').waitFor()
  await panel.getByRole('treeitem').filter({ hasText: 'FrameLayout' }).click()
  await text('左 40 dp').waitFor()
  await text('下 140 dp').waitFor()
  await page.keyboard.press('Escape')
  await panel.getByLabel('间距测量结果').waitFor({ state: 'hidden' })
})

test('layout converts custom lengths in either direction at current density', async () => {
  await captureFixture()
  await write('display', 'Physical density: 480')
  await inspectorPanes()
  await button('换算 px 和 dp').click()
  await dialog().getByLabel('像素 px').fill('90')
  assert.equal(await dialog().getByLabel('密度无关像素 dp').inputValue(), '30')
  await dialog().getByLabel('密度无关像素 dp').fill('12.5')
  assert.equal(await dialog().getByLabel('像素 px').inputValue(), '37.5')
  await page.keyboard.press('Escape')
})

test('layout locator code distinguishes repeated IDs and escapes text literals', async () => {
  const xml = await captureFixture()
  await write(
    'hierarchy.xml',
    xml
      .replace('dev.a:id/title', 'dev.a:id/open')
      .replace('TextView', 'Button')
      .replace('HiTools', 'Hi&quot;Tools')
  )
  await inspectorPanes()
  await panel.locator('canvas.luna-image-viewer-image').click()
  assert.ok(await panel.getByLabel('长度单位').locator('option[value=dp]').isDisabled())
  await button('生成定位代码').click()
  const code = dialog().locator('pre')
  assert.match(await code.innerText(), /driver\.find_element\(AppiumBy\./)
  assert.match(await code.innerText(), /Hi/)
  await dialog().getByLabel('自动化框架').selectOption('java')
  assert.match(await code.innerText(), /new UiSelector\(\).*text\("Hi\\"Tools"\)/)
  await dialog().getByLabel('自动化框架').selectOption('u2')
  assert.match(await code.innerText(), /text="Hi\\"Tools"/)
  await page.keyboard.press('Escape')
  await saveToOutput()
  await button('保存组件截图').click()
  await until(async () => (await readdir(dir)).includes('output'))
  const png = await readFile(file('output'))
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [200, 80])
})

test('layout auto refresh is opt-in, never overlaps a pending capture and pauses on inactive tabs', async () => {
  const xml = await captureFixture()
  await inspectorPanes()
  const auto = panel.getByLabel('自动刷新间隔')
  assert.equal(await auto.inputValue(), '0')
  const count = async () => (await read('commands')).match(/exec-out screencap/g)?.length
  await write('hierarchy.xml', xml.replace('HiTools', 'Updated'))
  await hold(() => auto.selectOption('2'))
  try {
    await delay(2250)
    assert.equal(await count(), 2)
  } finally {
    await release()
  }
  await panel.getByRole('treeitem').filter({ hasText: 'Updated' }).waitFor()
  await tab('进程')
  await delay(2250)
  assert.equal(await count(), 2)
  await tab('布局')
  await until(async () => (await count()) === 3)
  await auto.selectOption('0')
  await delay(2250)
  assert.equal(await count(), 3)
})

test('layout compact and XML trees share the selected widget, grouped labels and expansion', async () => {
  await captureFixture()
  await inspectorPanes()
  await text('组件总数').waitFor()
  const row = panel.getByRole('treeitem').filter({ hasText: 'HiTools' })
  assert.doesNotMatch(await row.innerText(), /android.widget/)
  await row.click()
  const detail = panel.locator('.inspect-detail')
  for (const label of ['基本信息', '资源 ID', '位置与尺寸', '中心坐标', '交互状态', '可点击', '定位信息'])
    await detail.getByText(label, { exact: true }).waitFor()
  await detail.getByText('交互状态').click()
  assert.equal(await detail.getByText('可点击').isVisible(), false)
  await detail.getByText('交互状态').click()
  await button('显示英文属性名').click()
  await detail.getByText('clickable', { exact: true }).waitFor()
  await panel.getByLabel('组件树模式').selectOption('xml')
  assert.match(await row.textContent(), /<node.*android.widget.Button/)
  assert.equal(await row.getAttribute('aria-selected'), 'true')
  await button('全部折叠').click()
  assert.equal(await row.count(), 0)
  await button('全部展开').click()
  await row.waitFor()
  await page.reload()
  await nav('设备管理')
  await page.getByLabel('选择设备').selectOption('review')
  await inspectorPanes()
  assert.equal(await panel.getByLabel('组件树模式').inputValue(), 'xml')
})

test('layout search filters attributes, highlights matches in place and cycles without clearing the query', async () => {
  await captureFixture()
  await inspectorPanes()
  const input = panel.getByPlaceholder('搜索组件或属性')
  await page.keyboard.press('Control+f')
  assert.ok(await input.evaluate((e) => document.activeElement === e))
  await input.fill('id:dev.a')
  await text('1/2').waitFor()
  assert.equal(await panel.getByRole('treeitem').filter({ hasText: 'FrameLayout' }).count(), 1)
  await button('全部折叠').click()
  assert.equal(await panel.getByRole('treeitem').count(), 1)
  await input.press('Enter')
  await text('2/2').waitFor()
  await text('100 × 38').waitFor()
  await input.press('Shift+Enter')
  await text('200 × 80').waitFor()
  await button('上一个匹配项').click()
  await text('100 × 38').waitFor()
  assert.equal(await input.inputValue(), 'id:dev.a')
  for (const query of ['clickable:true', 'class:button', 'text:hitools', 'dev.a:id/open']) {
    await input.fill(query)
    await text('1/1').waitFor()
    await text('200 × 80').waitFor()
  }
  await input.fill('text:Button')
  await text('没有匹配的组件').waitFor()
  await input.press('Escape')
  assert.equal(await input.inputValue(), '')
})

test('layout context menus select overlapping layers and export an unmarked widget crop', async () => {
  await captureFixture()
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  await canvas.click({ button: 'right' })
  await moreItem('选择重叠组件').click()
  await page.getByRole('menuitemradio', { name: /FrameLayout/ }).click()
  await text('360 × 640').waitFor()
  const row = panel.getByRole('treeitem').filter({ hasText: 'HiTools' })
  await row.click({ button: 'right' })
  assert.ok(await moreItem('复制内容描述').isDisabled())
  await saveToOutput()
  await moreItem('保存组件截图').click()
  await until(async () => (await readdir(dir)).includes('output'))
  const png = await readFile(file('output'))
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [200, 80])
  assert.deepEqual(
    await page.evaluate(async (src) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + src
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.drawImage(img, 0, 0)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }, png.toString('base64')),
    [37, 100, 188, 255]
  )
  await panel.locator('.inspect-crumbs').getByText('FrameLayout').click()
  await text('360 × 640').waitFor()
})

test('layout context copies original values and device coordinates without sending input', async () => {
  await captureFixture()
  await inspectorPanes()
  const row = panel.getByRole('treeitem').filter({ hasText: 'HiTools' })
  await app.evaluate(({ clipboard, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    globalThis.restoreLayoutCopy = [clipboard.writeText, win.isFocused]
    win.isFocused = () => true
    clipboard.writeText = (value) => {
      globalThis.layoutCopy = value
    }
  })
  try {
    const copied = () => app.evaluate(() => globalThis.layoutCopy)
    for (const [title, value] of [
      ['复制资源 ID', 'dev.a:id/open'],
      ['复制 XPath', '//*[@resource-id="dev.a:id/open"]'],
      ['复制中心坐标', '180,320'],
      ['复制 ADB 点击命令', 'adb shell input tap 180 320']
    ]) {
      await row.click({ button: 'right' })
      await moreItem(title).click()
      await until(async () => (await copied()) === value)
    }
    await button('复制文字颜色').click()
    await until(async () => (await copied()) === '#FFFFFF')
    await button('复制背景颜色').click()
    await until(async () => (await copied()) === '#2564BC')
    await button('复制全部属性').click()
    await until(async () => (await copied()).includes('clickable=true'))
    assert.match(await copied(), /text=HiTools/)
    assert.doesNotMatch(await read('commands'), /input tap/)
  } finally {
    await app.evaluate(({ clipboard, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      ;[clipboard.writeText, win.isFocused] = globalThis.restoreLayoutCopy
      delete globalThis.restoreLayoutCopy
      delete globalThis.layoutCopy
    })
  }
})

test('layout keeps a repeated node on an identical snapshot and avoids guessing when it changes', async () => {
  const xml = (await captureFixture())
    .replace('dev.a:id/title', 'dev.a:id/open')
    .replace('TextView', 'Button')
    .replace('Another', 'HiTools')
  await write('hierarchy.xml', xml)
  await inspectorPanes()
  await panel.locator('canvas.luna-image-viewer-image').click()
  await text('200 × 80').waitFor()
  await hold(() => button('刷新布局').click())
  await release()
  await until(async () => (await read('commands')).match(/dev\.hitools\.device\.Layout \//g)?.length === 2)
  await until(() => button('保存 XML').isEnabled())
  await text('200 × 80').waitFor()
  await write('hierarchy.xml', xml.replace('[280,360]', '[281,360]'))
  await button('刷新布局').click()
  await text('组件总数').waitFor()
})

test('layout refresh restores the same widget after reorder and clears a missing or ambiguous match', async () => {
  const xml = await captureFixture()
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  await canvas.click()
  await button('放大').click()
  const width = await canvas.evaluate((el) => el.style.width)
  const input = panel.getByPlaceholder('搜索组件或属性')
  await input.fill('id:open')
  const changed = xml
    .replace(
      '<node class="android.widget.Button"',
      '<node class="android.view.View"/><node class="android.widget.Button"'
    )
    .replace('HiTools', 'Renamed')
  await write('hierarchy.xml', changed)
  await page.keyboard.press('F5')
  await panel.locator('.inspect-detail').getByText('Renamed').waitFor()
  assert.equal(await input.inputValue(), 'id:open')
  assert.equal(await canvas.evaluate((el) => el.style.width), width)
  await write(
    'hierarchy.xml',
    changed
      .replace('dev.a:id/title', 'dev.a:id/open')
      .replace('TextView', 'Button')
      .replace('Another', 'Renamed')
  )
  await button('刷新布局').click()
  await text('组件总数').waitFor()
  assert.equal(await panel.locator('.inspect-class').count(), 0)
  await input.clear()
  await canvas.click()
  await text('200 × 80').waitFor()
  await write('hierarchy.xml', xml.replace('dev.a:id/open', 'dev.a:id/replacement'))
  await button('刷新布局').click()
  await text('组件总数').waitFor()
  assert.equal(await panel.locator('.inspect-class').count(), 0)
})

test('layout refresh retains a labeled widget without an ID, other expanded branches and folded groups', async () => {
  const base = await captureFixture()
  const xml = base
    .replace(' resource-id="dev.a:id/open"', '')
    .replace(
      '<node class="android.widget.TextView"',
      '<node class="android.view.ViewGroup"><node class="android.widget.TextView"'
    )
    .replace('</hierarchy>', '</node></hierarchy>')
  await write('hierarchy.xml', xml)
  await inspectorPanes()
  await panel.getByRole('treeitem').filter({ hasText: 'ViewGroup' }).dblclick()
  await panel.getByRole('treeitem').filter({ hasText: 'Another' }).waitFor()
  await panel.locator('canvas.luna-image-viewer-image').click()
  await button('交互状态').click()
  await write('hierarchy.xml', xml.replace('[280,360]', '[285,360]'))
  await button('刷新布局').click()
  await text('205 × 80').waitFor()
  assert.equal(await button('交互状态').getAttribute('aria-expanded'), 'false')
  await panel.getByRole('treeitem').filter({ hasText: 'Another' }).waitFor()
  await button('返回页面概览').click()
  await text('组件总数').waitFor()
})

test('layout inspector links the screenshot, tree, attributes, XPath and untouched XML', async () => {
  const xml = await captureFixture()
  await tab('布局')
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  await button('保存 XML').waitFor()
  await until(() => button('保存 XML').isEnabled())
  await canvas.click()
  await text('200 × 80').waitFor()
  assert.equal(await panel.locator('.inspect-path button').innerText(), '//*[@resource-id="dev.a:id/open"]')
  assert.equal(await panel.locator('.inspect-class').innerText(), 'android.widget.Button')
  await panel.getByLabel('显示属性').check()
  await panel.locator('.inspect-xml').getByText('clickable', { exact: true }).first().waitFor()
  await button('全部折叠').click()
  await button('全部展开').click()
  await panel.getByPlaceholder('搜索组件或属性').fill('Another')
  await panel.getByRole('treeitem').filter({ hasText: 'Another' }).click()
  assert.equal(await panel.getByPlaceholder('搜索组件或属性').inputValue(), 'Another')
  await text('100 × 38').waitFor()
  await button('向右旋转').click()
  await canvas.click()
  await text('200 × 80').waitFor()
  await saveToOutput()
  await button('保存 XML').click()
  await text('XML 已保存').waitFor()
  assert.equal(await read('output'), xml)
  await tab('进程')
  await tab('布局')
  assert.equal(await panel.locator('.inspect-class').innerText(), 'android.widget.Button')
  const commands = await read('commands')
  assert.equal(commands.match(/dev\.hitools\.device\.Layout \//g).length, 1)
  assert.doesNotMatch(commands, /uiautomator dump/)
})
test('layout XPath resolves the selected node in exported XML without a unique resource id', async () => {
  const xml = (await captureFixture())
    .replace('dev.a:id/open', 'dev.a:id/title')
    .replace(
      '<node class="android.widget.Button"',
      '<node class="android.view.View"/><node class="android.widget.Button"'
    )
  await write('hierarchy.xml', xml)
  await tab('布局')
  await until(() => button('保存 XML').isEnabled())
  await panel.locator('canvas.luna-image-viewer-image').click()
  await text('200 × 80').waitFor()
  const path = await panel.locator('.inspect-path button').getAttribute('title')
  const match = await page.evaluate(
    ({ xml, path }) => {
      const doc = new DOMParser().parseFromString(xml, 'application/xml')
      const result = doc.evaluate(path, doc, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null)
      return [result.snapshotLength, result.snapshotItem(0)?.getAttribute('text')]
    },
    { xml, path }
  )
  assert.deepEqual(match, [1, 'HiTools'])
})
test('layout retries a rotated frame once and never overlays a persistently incompatible tree', async () => {
  const xml = await captureFixture()
  await write('display', 'Display: mDisplayId=0\n cur=360x640\n mRotation=0\n')
  await write('rotated', xml.replace('rotation="0"', 'rotation="2"'))
  await tab('布局')
  await until(() => button('保存 XML').isEnabled())
  assert.equal((await read('commands')).match(/exec-out screencap/g)?.length, 2)
  await write('hierarchy.xml', xml.replace('[360,640]', '[640,360]'))
  await button('刷新布局').click()
  await panel.getByText(/屏幕方向或尺寸已变化/).waitFor()
  assert.equal((await read('commands')).match(/exec-out screencap/g)?.length, 4)
  assert.ok(await button('复制 XML').isDisabled())
  assert.ok(await button('保存截图').isEnabled())
  assert.equal(await panel.locator('.inspect-xml').count(), 0)
})
test('layout selects the last ordinary click made while waiting for the matching tree', async () => {
  await captureFixture()
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  await canvas.click({ position: { x: 10, y: 10 } })
  await text('100 × 38').waitFor()
  await hold(() => button('刷新布局').click())
  try {
    await text('正在读取组件树…').waitFor()
    await canvas.click({ position: { x: 110, y: 90 } })
    await canvas.click()
    await text('已记录点击位置，正在读取组件树…').waitFor()
    assert.equal(await panel.locator('.inspect-class').count(), 0)
  } finally {
    await release()
  }
  await panel.locator('.inspect-class').waitFor()
  assert.equal(await panel.locator('.inspect-class').innerText(), 'android.widget.Button')
  await text('200 × 80').waitFor()
})

test('layout clears the old selection outside an Android dialog and leaves the measurement anchor intact', async () => {
  const xml = await captureFixture()
  await write('hierarchy.xml', xml.replace('[0,0][360,640]', '[20,100][340,540]'))
  await inspectorPanes()
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  const outside = { position: { x: 12, y: 61 } }
  await canvas.click()
  await text('200 × 80').waitFor()
  await canvas.click(outside)
  assert.equal(await panel.locator('.inspect-class').count(), 0)
  await canvas.click()
  await button('测量间距').click()
  await canvas.click(outside)
  await panel.getByLabel('测量标注').getByText('200 × 80 px').waitFor()
})

test('layout refresh shows the new screenshot before XML and recovers after a busy window', async () => {
  await captureFixture()
  await tab('布局')
  const canvas = panel.locator('canvas.luna-image-viewer-image')
  await until(() => button('保存 XML').isEnabled())
  await canvas.click()
  await text('200 × 80').waitFor()
  await captureFixture(400)
  await write('legacy-layout')
  await write('layout-busy')
  await hold(() => button('刷新布局').click())
  try {
    await text('正在读取组件树…').waitFor()
    assert.equal(await canvas.getAttribute('width'), '400')
    await canvas.click({ position: { x: 10, y: 10 } })
    assert.equal(await panel.locator('.inspect-class').count(), 0)
    assert.equal(await button('复制 XML').isEnabled(), false)
    assert.equal(await button('刷新布局').isEnabled(), false)
  } finally {
    await release()
  }
  await text('截图已更新。界面持续变化，请稍后刷新组件树。').waitFor()
  assert.equal(await button('保存 XML').isEnabled(), false)
  assert.equal(await button('保存截图').isEnabled(), true)
  assert.equal(await canvas.getAttribute('width'), '400')
  assert.doesNotMatch(await panel.innerText(), /No such file|data\/local\/tmp/)
  await rm(file('layout-busy'))
  await captureFixture()
  await button('刷新布局').click()
  await until(() => button('保存 XML').isEnabled())
  await text('200 × 80').waitFor()
  await canvas.click()
  await text('200 × 80').waitFor()
  const commands = await read('commands')
  assert.match(commands, /exec-out screencap[^]*dev\.hitools\.device\.Layout/)
  assert.equal(commands.match(/uiautomator dump/g).length, 2)
})
async function testVideo(mimeType) {
  return page.evaluate(async (mimeType) => {
    const c = document.createElement('canvas')
    const stream = c.captureStream(10)
    const rec = new MediaRecorder(stream, { mimeType })
    const bytes = new Promise(
      (resolve) =>
        (rec.ondataavailable = async (e) => resolve(Array.from(new Uint8Array(await e.data.arrayBuffer()))))
    )
    rec.start()
    for (let i = 0; i < 4; i++) {
      c.getContext('2d').fillRect(0, 0, 10 + i, 20)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    rec.stop()
    stream.getTracks().forEach((t) => t.stop())
    return bytes
  }, mimeType)
}
const videoPreview = () => dialog().getByLabel('本地录屏预览')
const closePreview = () => dialog().getByRole('button', { name: '关闭' }).click()
async function startMovie() {
  await button('录屏').click()
  await dialog().getByRole('button', { name: '开始录屏' }).click()
}
async function saveMovie() {
  await saveToOutput()
  await dialog().getByRole('button', { name: '保存 MP4' }).click()
  await dialog().getByText('录屏已保存').waitFor()
}
test('screen recording starts from overview, previews the MP4, and stops on tab change', async () => {
  await prepareMovie()
  await button('录屏').click()
  await dialog().getByLabel('分辨率').selectOption('480')
  await dialog().getByLabel('码率').selectOption('2')
  await dialog().getByLabel('时长上限').selectOption('15')
  await dialog().getByRole('button', { name: '开始录屏' }).click()
  await text('00:01').waitFor()
  const stop = button('停止录屏')
  assert.equal(await stop.locator('.recording-pill time').count(), 1)
  assert.equal(await stop.evaluate((el) => el.offsetHeight), 28)
  if (process.env.HITOOLS_OVERVIEW_SHOTS) {
    const bar = await panel.locator('.overview-tools').boundingBox()
    const more = await button('更多操作').boundingBox()
    const clip = { ...bar, width: more.x + more.width + 8 - bar.x }
    const toggle = page.locator('[title="切换到深色"], [title="切换到浅色"]').first()
    for (let i = 0; i < 2; i++) {
      const theme = await page.locator('.shell').getAttribute('data-theme')
      await page.mouse.move(0, 0)
      await page.screenshot({
        path: 'release/recording-pill-' + theme + '.png',
        clip,
        animations: 'disabled'
      })
      await toggle.click()
    }
  }
  assert.ok(await button('更多操作').isDisabled())
  assert.ok(await button('字体缩放').isDisabled())
  assert.match(await read('commands'), /dev\.hitools\.device\.Record .* 480 2 15/)
  await button('停止录屏').click()
  const video = videoPreview()
  await video.waitFor()
  await until(() => video.evaluate((v) => v.readyState >= 1 && v.videoWidth > 0))
  await saveMovie()
  assert.deepEqual(await readFile(file('output')), await readFile(file('movie.mp4')))
  await closePreview()
  await button('截图').click()
  await dialog().getByAltText('设备截图').waitFor()
  await closePreview()
  assert.equal(await button('媒体记录').innerText(), '')
  if (process.env.HITOOLS_OVERVIEW_SHOTS)
    await panel
      .locator('.overview-tools')
      .screenshot({ path: 'release/overview-recordings.png', scale: 'css' })
  await button('媒体记录').click()
  await dialog().getByAltText('历史截图').waitFor()
  assert.equal(await dialog().locator('.history-list button').count(), 2)
  await dialog().getByRole('button', { name: '录屏', exact: true }).click()
  await video.waitFor()
  await closePreview()
  await startMovie()
  await button('停止录屏').waitFor()
  await tab('布局')
  assert.equal(await button('录屏').count(), 0)
  await tab('概览')
  await button('媒体记录').click()
  await video.waitFor()
  await closePreview()
  assert.equal((await run('', 'recordings')).length, 2)
  assert.equal((await run('', 'captureHistory')).length, 3)
  await button('录屏').click()
  await dialog().getByRole('button', { name: '取消' }).click()
  assert.equal((await read('commands')).match(/dev\.hitools\.device\.Record /g)?.length, 2)
})
test('capture history groups exports, restores saved files offline and removes only the index entry', async () => {
  const movie = await prepareMovie()
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async (_w, opts) => ({ filePath: opts.defaultPath, canceled: false })
  })
  await button('截图').click()
  await dialog().getByAltText('设备截图').waitFor()
  await closePreview()
  await startMovie()
  await button('停止录屏').click()
  await videoPreview().waitFor()
  await dialog().getByRole('button', { name: '保存 MP4' }).click()
  await dialog().getByText('录屏已保存').waitFor()
  await dialog().locator('.history-list button').last().click()
  await dialog().getByRole('button', { name: '保存 PNG' }).click()
  await dialog().getByText('截图已保存').waitFor()
  const clips = await run('', 'captureHistory')
  assert.equal(clips.length, 2)
  for (const clip of clips) {
    assert.ok(clip.saved)
    assert.deepEqual(
      await readFile(join(dir, 'HiTools', clip.fileName)),
      clip.kind === 'image' ? await readFile(file('screen.png')) : movie
    )
  }
  await closePreview()
  if (process.env.HITOOLS_OVERVIEW_SHOTS) {
    if (await page.getByTitle('切换到深色').count()) await page.getByTitle('切换到深色').click()
    await page.mouse.move(0, 0)
    await panel
      .locator('.overview-tools')
      .screenshot({ path: 'release/capture-tools-dark.png', animations: 'disabled' })
    const bar = await panel.locator('.overview-tools').boundingBox()
    const more = await button('更多操作').boundingBox()
    await page.screenshot({
      path: 'release/overview-icons.png',
      clip: { ...bar, width: more.x + more.width + 8 - bar.x },
      animations: 'disabled'
    })
    await button('媒体记录').click()
    await dialog().locator('.history-list button').last().click()
    await dialog()
      .getByAltText('历史截图')
      .evaluate((el) => el.decode())
    await page.mouse.move(0, 0)
    await dialog().screenshot({
      path: 'release/capture-history-dark.png',
      scale: 'css',
      animations: 'disabled'
    })
    await closePreview()
    await page.getByTitle('切换到浅色').click()
  }
  const profile = file('restore-captures')
  await mkdir(profile, { recursive: true })
  await copyFile(file('capture-history.json'), join(profile, 'capture-history.json'))
  await write('scan-error')
  await copyFile(file('adb-path.txt'), join(profile, 'adb-path.txt'))
  const executablePath = process.env.HITOOLS_EXECUTABLE
  const second = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
  })
  try {
    const restored = await second.firstWindow()
    restored.setDefaultTimeout(6000)
    await restored.getByRole('navigation').getByRole('button', { name: '设备管理' }).click()
    await restored.locator('.adb-empty').waitFor()
    await restored.getByRole('button', { name: '媒体记录' }).click()
    const media = restored.getByRole('dialog')
    await media.locator('video').waitFor()
    await until(() => media.locator('video').evaluate((v) => v.readyState >= 1))
    assert.notEqual(await media.locator('video').getAttribute('src'), clips[1].url)
    await media.getByRole('button', { name: '截图', exact: true }).click()
    await media.getByAltText('历史截图').evaluate((el) => el.decode())
    await media.getByRole('button', { name: '移除', exact: true }).click()
    await media.getByRole('button', { name: '确认移除' }).click()
    await media.locator('video').waitFor()
    assert.deepEqual(
      await readFile(join(dir, 'HiTools', clips[0].fileName)),
      await readFile(file('screen.png'))
    )
    assert.equal(JSON.parse(await readFile(join(profile, 'capture-history.json'), 'utf8')).length, 1)
    await rename(join(dir, 'HiTools', clips[1].fileName), file('moved-video.mp4'))
    await media.getByRole('button', { name: '显示文件' }).click()
    await media.getByText('文件已移动、删除或被修改').waitFor()
    assert.deepEqual(await readFile(file('moved-video.mp4')), movie)
  } finally {
    await second.close()
  }
})

test('screen recording rejects invalid settings and incomplete transfers without blocking screenshots', async () => {
  await captureFixture()
  await assert.rejects(run('review', 'recordScreen', 'invalid', '{}'))
  await write('movie.mp4', 'bad')
  await startMovie()
  await text('00:01').waitFor()
  await button('停止录屏').click()
  await panel.getByText(/录屏文件不完整/).waitFor()
  assert.equal(await button('媒体记录').innerText(), '')
  await button('截图').click()
  await dialog().getByAltText('设备截图').waitFor()
  await closePreview()
})
async function prepareMovie() {
  await captureFixture()
  const movie = Buffer.from(await testVideo('video/mp4;codecs=avc1.42E01E'))
  await write('movie.mp4', movie)
  return movie
}
async function takeMovie() {
  await startMovie()
  await button('停止录屏').click()
  const url = await videoPreview().getAttribute('src')
  await closePreview()
  return url
}
test('screen recording remains playable and exportable after switching devices and a failed scan', async () => {
  const bytes = await prepareMovie()
  const url = await takeMovie()
  const select = page.getByLabel('选择设备')
  await select.selectOption('192.168.0.2:5555')
  await saveToOutput()
  await page.getByRole('button', { name: '媒体记录' }).click()
  const video = dialog().locator('video')
  await until(() => video.evaluate((v) => v.readyState >= 1))
  assert.equal(await video.getAttribute('src'), url)
  await write('scan-error')
  await assert.rejects(run('', 'devices'))
  await dialog().getByRole('button', { name: '保存 MP4' }).click()
  await until(async () => (await readdir(dir)).includes('output'))
  assert.deepEqual(await readFile(file('output')), bytes)
})
test('screen recording can be removed from the overview library after disconnect', async () => {
  await prepareMovie()
  const url = await takeMovie()
  await write('scan-error')
  await assert.rejects(run('', 'devices'))
  await page.locator('.adb-empty').waitFor({ timeout: 8000 })
  const library = page.getByRole('button', { name: '媒体记录' })
  await library.click()
  assert.equal(await videoPreview().getAttribute('src'), url)
  await dialog().getByRole('button', { name: '移除' }).click()
  await dialog().getByRole('button', { name: '确认移除' }).click()
  await dialog().waitFor({ state: 'hidden' })
  assert.equal(await library.innerText(), '')
  await library.click()
  await dialog().getByText('暂无截图或录屏').waitFor()
  await closePreview()
  assert.deepEqual(await run('', 'recordings'), [])
})
test('screen recording survives a post-transfer identity probe failure as a local copy', async () => {
  const bytes = await prepareMovie()
  await write('fail-final')
  await startMovie()
  await button('停止录屏').click()
  await button('录屏').waitFor()
  await until(async () => (await readdir(dir)).includes('probe-error'))
  await page.getByRole('button', { name: '媒体记录' }).click()
  await dialog()
    .getByText(/未能确认设备身份/)
    .waitFor()
  await saveToOutput()
  await dialog().getByRole('button', { name: '保存 MP4' }).click()
  await until(async () => (await readdir(dir)).includes('output'))
  assert.deepEqual(await readFile(file('output')), bytes)
})
for (const scenario of ['late-ready', 'truncated', 'missing-track']) {
  test('screen recording keeps the previous video on ' + scenario, async () => {
    const movie = await prepareMovie()
    const url = await takeMovie()
    if (scenario === 'late-ready') await write('late-ready')
    else if (scenario === 'truncated') await write('movie.mp4', movie.subarray(0, 20))
    else {
      const corrupted = Buffer.from(movie)
      const track = corrupted.indexOf('vide')
      assert.ok(track > 0)
      corrupted.write('soun', track)
      await write('movie.mp4', corrupted)
    }
    await startMovie()
    if (scenario === 'late-ready') {
      await until(async () => (await readdir(dir)).includes('pending'))
      await button('取消录屏').click()
    } else await button('停止录屏').click()
    await button('录屏').waitFor()
    await button('媒体记录').click()
    assert.equal(await videoPreview().getAttribute('src'), url)
    await saveMovie()
    assert.deepEqual(await readFile(file('output')), movie)
  })
}
test('screen recording reports failed touch restoration without losing the video', async () => {
  await prepareMovie()
  await write('restore-error')
  await takeMovie()
  await page
    .getByText(/未能恢复.*触摸位置/)
    .first()
    .waitFor()
})
test('screen recording recovers a complete file when adb exits with a late error', async () => {
  const data = await prepareMovie()
  await write('late-exit')
  await startMovie()
  await button('停止录屏').click()
  await button('录屏').waitFor()
  const [local] = await run('', 'recordings')
  assert.ok(local?.unverified)
  await saveToOutput()
  await run('review', 'saveRecording', local.url)
  assert.deepEqual(await readFile(file('output')), data)
})
test('screen recording rejects a corrupt payload and retains both successful recordings', async () => {
  const movie = await prepareMovie()
  const original = await takeMovie()
  const corrupt = Buffer.from(movie)
  let count = 0
  for (let i = 0; i + 8 <= corrupt.length;) {
    const length = corrupt.readUInt32BE(i)
    assert.ok(length >= 8)
    if (corrupt.toString('ascii', i + 4, i + 8) === 'mdat') {
      corrupt.fill(0, i + 8, i + length)
      count++
    }
    i += length
  }
  assert.ok(count > 0)
  await write('movie.mp4', corrupt)
  await startMovie()
  await button('停止录屏').click()
  await panel.getByText(/录屏文件不完整/).waitFor()
  await button('媒体记录').click()
  assert.equal(await dialog().locator('.history-list button').count(), 1)
  assert.equal(await videoPreview().getAttribute('src'), original)
  await closePreview()
  await write('movie.mp4', movie)
  await startMovie()
  await button('停止录屏').click()
  await videoPreview().waitFor()
  assert.equal(await dialog().locator('.history-list button').count(), 2)
  assert.notEqual(await videoPreview().getAttribute('src'), original)
  await saveMovie()
  assert.deepEqual(await readFile(file('output')), movie)
})
test('screen recording blocks accidental window close and survives a disconnect in the save dialog', async () => {
  const movie = await prepareMovie()
  await takeMovie()
  const blocked = await app.evaluate(({ BrowserWindow, dialog }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const old = dialog.showMessageBoxSync
    let prevented = false
    dialog.showMessageBoxSync = () => 0
    try {
      win.emit('close', {
        preventDefault: () => {
          prevented = true
        }
      })
    } finally {
      dialog.showMessageBoxSync = old
    }
    return prevented
  })
  assert.equal(blocked, true)
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = () =>
      new Promise((resolve) => {
        globalThis.finishPicker = () => resolve({ filePath, canceled: false })
      })
  }, file('output'))
  await button('媒体记录').click()
  await dialog().getByRole('button', { name: '保存 MP4' }).click()
  await until(() => app.evaluate(() => !!globalThis.finishPicker))
  try {
    await write('scan-error')
    await assert.rejects(run('', 'devices'))
  } finally {
    await app.evaluate(() => {
      globalThis.finishPicker()
      delete globalThis.finishPicker
    })
    await saveToOutput()
  }
  await until(async () => (await readdir(dir)).includes('output'))
  assert.deepEqual(await readFile(file('output')), movie)
})
test('screen capture copies PNG, exports rotated pixels, resets and recaptures', async () => {
  await captureFixture()
  await button('截图').click()
  await panel.getByAltText('设备截图').waitFor()
  await button('1:1').click()
  await button('向右旋转').click()
  await saveToOutput()
  await button('保存').click()
  await text('截图已保存').waitFor()
  const bytes = await readFile(file('output'))
  assert.equal(bytes.readUInt32BE(16), 640)
  assert.equal(bytes.readUInt32BE(20), 360)
  await button('重置').click()
  await app.evaluate(({ clipboard, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    globalThis.restoreCopy = [clipboard.write, win.isFocused]
    win.isFocused = () => true
    clipboard.write = async ([item]) => {
      const blob = await item.getType('image/png')
      globalThis.copiedPng = Buffer.from(await blob.arrayBuffer()).toString('base64')
    }
  })
  try {
    await button('复制截图').click()
    await text('截图已复制').waitFor()
    assert.equal(
      await app.evaluate(() => globalThis.copiedPng),
      (await readFile(file('screen.png'))).toString('base64')
    )
  } finally {
    await app.evaluate(({ clipboard, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      ;[clipboard.write, win.isFocused] = globalThis.restoreCopy
      delete globalThis.restoreCopy
      delete globalThis.copiedPng
    })
  }
  await button('重新截图').click()
  await until(async () => (await read('commands')).match(/exec-out screencap/g)?.length === 2)
  await closePreview()
  await button('截图').click()
  await dialog().getByAltText('设备截图').waitFor()
  assert.equal((await read('commands')).match(/exec-out screencap/g)?.length, 3)
})

async function checkMenuColors() {
  const menu = page.getByRole('menu')
  const colors = await menu.evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.backgroundColor, style.color]
  })
  const shell = await page.locator('.shell').evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.backgroundColor, style.color]
  })
  assert.deepEqual(colors, shell)
}

test('terminal palette, context menu and session close work on the selected terminal', async () => {
  await tab('终端')
  const term = panel.locator('.xterm-screen:visible')
  await term.waitFor()
  await term.click()
  await page.keyboard.type('echo editing; ')
  await button('快捷命令').click()
  await page.getByPlaceholder('输入命令').fill('电池')
  await page.locator('.luna-command-palette-list li').first().click()
  await until(
    async () =>
      (await readdir(dir)).includes('terminal-input') &&
      (await read('terminal-input')).includes('dumpsys battery')
  )
  await delay(100)
  assert.equal(await read('terminal-input'), 'echo editing; dumpsys battery')
  await page.keyboard.press('Enter')
  await until(async () => (await read('terminal-input')).endsWith('battery\r'))
  await term.click({ button: 'right' })
  await checkMenuColors()
  await page.getByRole('menuitem', { name: '重置' }).click()
  await until(async () => (await read('commands')).match(/-tt/g)?.length === 2)
  await button('新建终端').click()
  await button('关闭终端 2').click()
  assert.equal(await button('终端 1').getAttribute('aria-pressed'), 'true')
  await button('关闭终端 1').click()
  assert.equal(await term.count(), 0)
})
test('multiline Logcat records wrap in the message column and stay intact through filtering', async () => {
  const message =
    'java.util.NoSuchElementException: 设备未就绪\n\tat android.os.Looper.loop(Looper.java:317)\n\tat com.example.' +
    'LongClassName'.repeat(12) +
    '.run()'
  await write(
    'new-log',
    Buffer.concat([
      logPacket(message, { tag: 'HidlToAidlSensorAdapter', priority: 5 }),
      logPacket('Unable to set callback.', { tag: 'FingerprintService', priority: 6 }),
      logPacket('Service started', { tag: 'ActivityManager', priority: 4 })
    ])
  )
  await tab('日志')
  const list = panel.locator('.luna-virtual-list')
  const rows = list.locator('.luna-virtual-list-items .luna-logcat-entry')
  await rows.nth(3).waitFor()
  await button('暂停').click()
  const stack = rows.nth(1).locator('.luna-logcat-message')
  assert.equal(await stack.textContent(), message)
  assert.equal(await rows.nth(1).locator('.luna-logcat-date').count(), 1)
  assert.ok(await stack.evaluate((el) => el.clientHeight > 3 * parseFloat(getComputedStyle(el).lineHeight)))
  assert.ok(await list.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  if (process.env.HITOOLS_LOG_SHOT)
    await panel.screenshot({ path: process.env.HITOOLS_LOG_SHOT, scale: 'css' })
  await button('自动换行').click()
  await until(async () => await list.evaluate((el) => el.scrollWidth > el.clientWidth))
  await button('自动换行').click()
  await until(async () => await list.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await panel.getByPlaceholder('过滤', { exact: true }).fill('Looper.java')
  await until(async () => (await rows.count()) === 1)
  assert.equal(await rows.first().locator('.luna-logcat-message').textContent(), message)
})
test('log views switch, filter, copy by context menu and clear only the local display', async () => {
  await write('new-log', logPacket('test warning', { pid: 456, tid: 518, tag: 'netd', priority: 5 }))
  await tab('日志')
  await text('test warning').waitFor()
  await button('暂停').click()
  await panel.getByLabel('最低日志级别').selectOption('W')
  await until(async () => (await panel.locator('.luna-logcat-message').count()) === 1)
  await text('456-518').waitFor()
  await panel.getByLabel('日志视图').selectOption('compact')
  await until(async () => (await panel.locator('.luna-logcat-pid').count()) === 0)
  await button('自动换行').click()
  await text('test warning').click({ button: 'right' })
  await checkMenuColors()
  await page.getByRole('menuitem', { name: '复制', exact: true }).waitFor()
  await page.getByRole('menuitem', { name: '清屏' }).click()
  await until(async () => (await panel.locator('.luna-logcat-message').count()) === 0)
  assert.doesNotMatch(await read('commands'), /logcat -c/)
})

test('paused Logcat retains its snapshot and does not reconnect on a tab change', async () => {
  await tab('日志')
  await panel.locator('.adb-log .luna-virtual-list-items .luna-logcat-message').first().waitFor()
  await button('暂停').click()
  const snapshot = await panel.locator('.luna-logcat-message').first().innerText()
  assert.equal(snapshot, 'preserved')
  await tab('进程')
  await text('u0_a1').waitFor()
  await tab('日志')
  await button('继续').waitFor()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  )
  assert.equal(await panel.locator('.luna-logcat-message').first().innerText(), snapshot)
  assert.equal((await read('commands')).match(/logcat -B/g)?.length, 1)
  const fresh = 'resumed'
  await write('new-log', logPacket(fresh))
  await button('继续').click()
  await text(fresh).waitFor()
  assert.deepEqual(
    await panel.locator('.adb-log .luna-virtual-list-items .luna-logcat-message').allTextContents(),
    [snapshot, 'resumed']
  )
})
test('Logcat resumes from the last nanosecond and recovers more than 300 records', async () => {
  await tab('日志')
  await text('preserved').waitFor()
  await button('暂停').click()
  const packets = Array.from({ length: 350 }, (_, i) => {
    const packet = logPacket('entry-' + i)
    packet.writeUInt32LE(266123457 + i, 16)
    return packet
  })
  const earlier = logPacket('one nanosecond earlier')
  earlier.writeUInt32LE(266123455, 16)
  await write('initial-log', Buffer.concat([earlier, logPacket('preserved')]))
  await write('new-log', Buffer.concat([logPacket('preserved'), ...packets]))
  await button('继续').click()
  await panel.getByText('352 / 352 条').waitFor()
  const commands = (await read('commands')).match(/logcat -B -T [\d.]+/g)
  assert.deepEqual(commands, [
    'logcat -B -T 300',
    'logcat -B -T ' + logPacket('preserved').readUInt32LE(12) + '.266123455'
  ])
  await button('暂停').click()
  const evicted = logPacket('evicted')
  evicted.writeUInt32LE(266124000, 16)
  await write('initial-log', evicted)
  await rm(file('new-log'))
  await button('继续').click()
  await panel.getByText(/部分日志可能缺失/).waitFor()
})
test('switching ADB tabs keeps open shells, but returning from another tool only starts the selected one', async () => {
  await tab('终端')
  const ready = panel.locator('.xterm-screen:visible')
  await ready.waitFor()
  await button('新建终端').click()
  await ready.waitFor()
  await tab('进程')
  await text('u0_a1').waitFor()
  await tab('终端')
  await ready.waitFor()
  await until(async () => (await read('commands')).match(/-tt/g)?.length === 2)
  await nav('JSON 格式化')
  await page.locator('.json-workspace:visible').waitFor()
  await write('commands')
  await nav('设备管理')
  await ready.waitFor()
  await until(async () => (await read('commands')).match(/-tt/g)?.length === 1)
  await button('终端 1').click()
  await ready.waitFor()
  await until(async () => (await read('commands')).match(/-tt/g)?.length === 2)
})
test('returning to a different panel does not reopen hidden shell sessions', async () => {
  await tab('终端')
  await panel.locator('.xterm-screen:visible').waitFor()
  await tab('进程')
  await text('u0_a1').waitFor()
  await nav('JSON 格式化')
  await page.locator('.json-workspace:visible').waitFor()
  await write('commands')
  await nav('设备管理')
  await until(async () => (await read('commands')).includes('ps -A'))
  await text('u0_a1').waitFor()
  assert.doesNotMatch(await read('commands'), /-tt/)
  await tab('终端')
  await panel.locator('.xterm-screen:visible').waitFor()
})

const run = (...args) => page.evaluate((args) => window.desktop.adb.run(...args), args)
async function saveToOutput() {
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, file('output'))
}
test('a local file created during download survives and staging is cleaned up', async () => {
  await saveToOutput()
  await write('local-race')
  await assert.rejects(run('review', 'pull', '/sdcard/A.txt'))
  assert.equal(await read('output'), 'concurrent')
  assert.equal(
    (await readdir(dir)).some((name) => name.startsWith('.hitools-')),
    false
  )
})
test('single APK export suggests the app name before package and version', async () => {
  await tab('应用')
  await selectFirst()
  await app.evaluate(({ dialog }) => {
    globalThis.originalSave = dialog.showSaveDialog
    dialog.showSaveDialog = async (_, options) => {
      globalThis.suggestedApk = options.defaultPath
      return { canceled: true }
    }
  })
  try {
    await runAppAction('导出 APK')
    await until(async () => !!(await app.evaluate(() => globalThis.suggestedApk)))
    assert.equal(await app.evaluate(() => globalThis.suggestedApk), 'First-dev.a-1.0.apk')
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = globalThis.originalSave
      delete globalThis.originalSave
      delete globalThis.suggestedApk
    })
  }
})
test('APK export refuses to replace a changed local file', async () => {
  await saveToOutput()
  await write('output', 'original')
  await write('local-race')
  await assert.rejects(run('review', 'exportApk', 'dev.a', '0'))
  assert.equal(await read('output'), 'concurrent')
})
test('download can create a new file and replace an unchanged confirmed file', async () => {
  await saveToOutput()
  await run('review', 'pull', '/sdcard/A.txt')
  assert.equal(await read('output'), 'downloaded')
  await write('output', 'original')
  await run('review', 'pull', '/sdcard/A.txt')
  assert.equal(await read('output'), 'downloaded')
})
test('performance lab selects apps, follows foreground, records across tabs, reopens and exports', async () => {
  await processFixture()
  await tab('性能')
  await button('选择监控对象').click()
  await dialog().getByPlaceholder('搜索应用名称或包名').fill('dev.a')
  await dialog().getByRole('button', { name: /First/ }).click()
  await panel.getByLabel('dev.a · 应用合计（2 个进程） · CPU 16%').waitFor()
  await panel.getByText('100 MiB', { exact: true }).first().waitFor()
  await button('指标设置').click()
  await dialog().getByLabel('网络流量').uncheck()
  await dialog().getByRole('button', { name: '确定' }).click()
  await until(async () => (await panel.getByText('下载速度', { exact: true }).count()) === 0)
  await panel.getByLabel('采样间隔').selectOption('2')
  await button('选择监控对象').click()
  await dialog().getByRole('button', { name: '跟随前台' }).click()
  await panel
    .getByText(/dev\.a · 应用合计/)
    .first()
    .waitFor()
  await panel.getByLabel('采样间隔').selectOption('1')
  await button('开始录制').click()
  await button('停止录制').waitFor()
  await tab('文件')
  await page.getByRole('tab', { name: '性能', exact: true }).locator('[title="性能录制中"]').waitFor()
  const count = async () => ((await read('commands')).match(/gfxinfo dev\.a framestats/g) || []).length
  const before = await count()
  await until(async () => (await count()) >= before + 2)
  await tab('性能')
  await button('停止录制').click()
  await dialog()
    .getByText(/性能报告/)
    .first()
    .waitFor()
  await dialog().getByText(/时长 \d{2}:\d{2}:\d{2}/).waitFor()
  await app.evaluate(({ dialog }, dir) => {
    globalThis.originalPerfSave = dialog.showSaveDialog
    dialog.showSaveDialog = async (_, opts) => ({
      canceled: false,
      filePath: dir + '/perf.' + opts.defaultPath.split('.').pop()
    })
  }, dir)
  try {
    for (const fmt of ['JSON', 'CSV', 'HTML']) {
      await dialog()
        .getByRole('button', { name: '导出 ' + fmt })
        .click()
      await until(async () => (await readdir(dir)).includes('perf.' + fmt.toLowerCase()))
    }
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = globalThis.originalPerfSave
      delete globalThis.originalPerfSave
    })
  }
  const data = JSON.parse(await read('perf.json'))
  assert.ok(data.points.length >= 2)
  assert.equal(data.points[0].pkg, 'dev.a')
  assert.equal(data.points[0].values.pss, 100)
  assert.ok(!data.meta.options.groups.includes('network'))
  assert.match(await read('perf.html'), /dev\.a/)
  assert.match(await read('perf.csv'), /dev\.a/)
  await page.keyboard.press('Escape')
  await page.reload()
  await nav('设备管理')
  await page.getByLabel('选择设备').selectOption('review')
  await tab('性能')
  await button('历史记录').click()
  await dialog().getByRole('button', { name: '查看报告' }).first().click()
  await dialog()
    .getByText(/性能报告/)
    .first()
    .waitFor()
})

test('performance shows AYA charts, keeps idle FPS distinct and stops polling while paused or hidden', async () => {
  // Overview also reads uptime. Only the performance sampler reads per-core frequencies.
  const samples = async () => ((await read('commands')).match(/scaling_cur_freq/g) || []).length
  await tab('性能')
  const monitor = panel.locator('.performance-metric')
  const values = panel.locator('.luna-performance-monitor-value')
  await text('FPS First').waitFor()
  await until(async () => (await values.last().innerText()) === '0')
  assert.equal(await monitor.locator('canvas').count(), 5)
  assert.deepEqual(await values.allInnerTexts(), ['50%', '25%', '75%', '3000MB', '0'])
  assert.deepEqual(await panel.locator('.luna-performance-monitor-title').allInnerTexts(), [
    'CPU 44.5°C',
    'CPU0 1555MHz',
    'CPU1 2200MHz',
    '内存 75%',
    'FPS First'
  ])
  assert.match(await panel.locator('.perf-info').innerText(), /已开机 1:01:01:01/)
  assert.match(await panel.locator('.battery-info').innerText(), /4.12V 34.3°C\s*83%/)
  assert.equal((await read('commands')).match(/query 0 dev.a/g)?.length, 1)
  const chart = monitor.first().locator('canvas')
  await button('暂停').click()
  const count = await samples()
  assert.ok(count > 0)
  const frozen = await chart.evaluate((c) => c.toDataURL())
  await delay(1200)
  assert.equal(await samples(), count)
  assert.equal(await chart.evaluate((c) => c.toDataURL()), frozen)
  await button('清空曲线').click()
  await until(async () => (await chart.evaluate((c) => c.toDataURL())) !== frozen)
  await button('继续').click()
  await until(async () => (await samples()) > count)
  await tab('概览')
  const hidden = await samples()
  await delay(1200)
  assert.equal(await samples(), hidden)
  await tab('性能')
  await until(async () => (await samples()) > hidden)
})
test('process monitor displays app icons and suffixes, sorts metrics and keeps a verified selection', async () => {
  const header = 'PID %CPU TIME+ RES UID USER NAME [ARGS]\n'
  await write(
    'top',
    header +
      '1 12.5 1:01.02 1024K 10001 u0_a1 dev.a:push dev.a:push\n2 9.1 0:49.95 33M 1000 system system_server system_server\n'
  )
  await tab('进程')
  const rows = panel.locator('tr.luna-data-grid-node')
  await text('First:push').waitFor()
  const footer = panel.locator('.device-list + .adb-status')
  assert.equal(await footer.innerText(), '共 2 个进程')
  assert.equal(await button('停止应用').innerText(), '停止应用')
  assert.equal(await panel.locator('.device-toolbar [role=status]').count(), 0)
  assert.ok((await footer.boundingBox()).y > (await rows.first().boundingBox()).y)
  assert.deepEqual(
    (await panel.locator('th').allTextContents()).map((t) => t.trim()),
    ['进程名称', '% CPU', 'CPU 时间', '内存', 'PID', '用户']
  )
  assert.equal(await rows.first().locator('td').first().innerText(), 'system_server')
  assert.equal(await rows.locator('img').count(), 1)
  assert.equal(await rows.first().evaluate((r) => r.clientHeight), 20)
  assert.ok(await panel.locator('th[data-id=res] .luna-data-grid-icon-caret-down').isVisible())
  await text('% CPU').click()
  await text('% CPU').click()
  await until(async () => (await rows.first().innerText()).startsWith('First:push'))
  assert.deepEqual(await rows.first().locator('td').allInnerTexts(), [
    'First:push',
    '12.5',
    '1:01.02',
    '1024K',
    '1',
    'u0_a1'
  ])
  await panel.getByLabel('仅显示应用').check()
  await until(async () => (await rows.count()) === 1)
  await panel.getByPlaceholder('过滤').fill('dev.a')
  assert.equal(await footer.innerText(), '共 1 个进程')
  if (process.env.HITOOLS_OVERVIEW_SHOTS)
    await panel.screenshot({ path: 'release/process-footer.png', scale: 'css' })
  await rows.first().click()
  assert.ok(await button('停止应用').isEnabled())
  await write('top', header + '1 3.8 1:01.12 33M 10001 u0_a1 dev.a:push dev.a:push\n')
  await text('3.8').waitFor({ timeout: 9000 })
  assert.equal((await read('commands')).match(/query 0 all/g)?.length, 1)
  assert.equal(await panel.locator('tr.luna-data-grid-selected').count(), 1)
  assert.ok(await button('停止应用').isEnabled())
  await write('top', header + '1 2.1 0:00.02 33M 10002 u0_a2 dev.a:push dev.a:push\n')
  await button('刷新').click()
  await text('没有匹配的进程').waitFor()
  assert.equal(await footer.innerText(), '共 0 个进程')
  assert.ok(await button('停止应用').isDisabled())
})
async function processFixture() {
  await write('ps', '42 10001 u0_a1 2048 00:00:12 dev.a:push\n43 10001 u0_a1 4096 00:00:23 dev.a\n')
  await write(
    'top',
    'PID %CPU TIME+ RES UID USER NAME [ARGS]\n42 12.5 0:12.01 2M 10001 u0_a1 dev.a:push dev.a:push\n43 3.5 0:23.02 4M 10001 u0_a1 dev.a dev.a\n'
  )
  await tab('进程')
  await text('First:push').waitFor()
  return text('First:push')
}

test('process links select the clicked subprocess, filter exact PIDs and monitor the whole package', async () => {
  await write(
    'initial-log',
    Buffer.concat([logPacket('target', { pid: 42 }), logPacket('other', { pid: 142 })])
  )
  await tab('日志')
  await panel.getByPlaceholder('标签').fill('old filter')
  const row = await processFixture()
  await text('First').click()
  await row.click({ button: 'right' })
  await moreItem('查看日志').click()
  await panel.getByPlaceholder('PID').waitFor()
  assert.equal(await panel.getByPlaceholder('PID').inputValue(), '42')
  const messages = panel.locator('.luna-virtual-list-items .luna-logcat-message')
  await messages.first().waitFor()
  assert.deepEqual(await messages.allTextContents(), ['target'])
  await panel.getByPlaceholder('PID').clear()
  await until(async () => (await messages.count()) === 2)
  await tab('进程')
  await button('性能监控').click()
  await panel.getByLabel('dev.a:push · PID 42 · CPU 12.5%').waitFor()
  await panel.getByLabel('dev.a · 应用合计（2 个进程） · RSS 6 MiB').waitFor()
  await panel.getByLabel('dev.a · 应用合计（2 个进程） · CPU 16%').waitFor()
  await button('暂停').click()
  await button('继续').click()
  await button('返回整机监控').click()
  await panel.locator('.battery').waitFor()
  await tab('进程')
  await row.click({ button: 'right' })
  await moreItem('查看应用').click()
  await panel.locator('[data-package="dev.a"][aria-selected="true"]').waitFor()
  assert.equal(await panel.getByPlaceholder('过滤名称或包名').inputValue(), 'dev.a')
  await button('列表视图').click()
  await panel.locator('tr.luna-data-grid-selected').waitFor()
  await panel.getByPlaceholder('过滤名称或包名').clear()
  await tab('进程')
  await row.click({ button: 'right' })
  await moreItem('查看应用').click()
  await until(async () => (await panel.locator('tr.luna-data-grid-node').count()) === 1)
  await panel.locator('tr.luna-data-grid-selected').filter({ hasText: 'dev.a' }).waitFor()
  await checkAppAction('应用信息', 'enabled')
  await tab('进程')
  await text('First').click()
  await button('查看日志').click()
  await until(async () => (await panel.getByPlaceholder('PID').inputValue()) === '43')
  await panel.getByPlaceholder('PID').clear()
  await tab('进程')
  await tab('日志')
  assert.equal(await panel.getByPlaceholder('PID').inputValue(), '')
})

test('process details, permission-aware menu and private data navigation', async () => {
  const row = await processFixture()
  await row.dblclick()
  await dialog().getByText('18', { exact: true }).waitFor()
  assert.match(await dialog().innerText(), /dev.a:push/)
  await dialog().getByLabel('关闭').click()
  await row.click({ button: 'right' })
  await until(async () => await moreItem('启动应用').isEnabled())
  assert.equal(await moreItem('结束进程').isDisabled(), true)
  assert.equal(await moreItem('打开数据目录').isDisabled(), true)
  await page.keyboard.press('Escape')
  await write('rooted')
  await row.click({ button: 'right' })
  await moreItem('打开数据目录').click()
  await panel.getByText('A.txt', { exact: true }).waitFor()
  assert.match(await read('commands'), /cd '\/data\/data\/dev.a'/)
})

test('process menu copies raw subprocess identifiers separately from the displayed label', async () => {
  const row = await processFixture()
  await app.evaluate(({ clipboard, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    globalThis.restoreProcessCopy = [clipboard.writeText, win.isFocused]
    win.isFocused = () => true
    clipboard.writeText = (value) => {
      globalThis.processText = value
    }
  })
  try {
    for (const [title, expected] of [
      ['复制包名', 'dev.a'],
      ['复制进程名', 'dev.a:push'],
      ['复制 PID', '42'],
      ['复制 UID', '10001']
    ]) {
      await row.click({ button: 'right' })
      await moreItem(title).click()
      await until(async () => (await app.evaluate(() => globalThis.processText)) === expected)
    }
  } finally {
    await app.evaluate(({ clipboard, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      ;[clipboard.writeText, win.isFocused] = globalThis.restoreProcessCopy
      delete globalThis.processText
      delete globalThis.restoreProcessCopy
    })
  }
})

test('process actions distinguish launch, restart and single PID termination', async () => {
  await write('rooted')
  const row = await processFixture()
  for (const name of ['启动应用', '重启应用', '结束进程']) {
    await row.click({ button: 'right' })
    await moreItem(name).click()
    await until(async () => await button('停止应用').isEnabled())
  }
  await until(async () => (await read('mutations')).includes('kill -TERM 42'))
  const commands = (await read('mutations')).trim().split('\n')
  assert.equal(commands.length, 4)
  assert.match(commands[0], /^am start .*dev.a\/.Main/)
  assert.equal(commands[1], 'am force-stop --user 0 dev.a')
  assert.equal(commands[2], commands[0])
  assert.equal(commands[3], 'kill -TERM 42')
})

test('process restart checks launcher before stopping and ending a PID requires signal permission', async () => {
  await processFixture()
  const args = ['42:10001:dev.a:push', '0']
  await assert.rejects(run('review', 'endProcess', ...args), /无权结束/)
  await write('no-launcher')
  await assert.rejects(run('review', 'restartProcess', ...args), /取消重启/)
  await assert.rejects(run('review', 'endProcess', '0:0:init', '0'), /进程已退出/)
  assert.equal(await read('mutations'), '')
})

test('a different UID using the package name cannot be stopped', async () => {
  await write('ps', '1 10002 u0_a2 10 00:00:00 dev.a\n')
  await tab('进程')
  await text('u0_a2').click({ button: 'right' })
  assert.equal(await button('停止应用').isDisabled(), true)
  for (const item of [
    '查看应用',
    '打开数据目录',
    '复制包名',
    '启动应用',
    '重启应用',
    '结束进程',
    '停止应用'
  ]) {
    assert.equal(await moreItem(item).isDisabled(), true)
    assert.match(await moreItem(item).getAttribute('title'), /归属/)
  }
  assert.equal(await moreItem('查看日志').isEnabled(), true)
  await page.keyboard.press('Escape')
})
test('a PID reassigned during confirmation cancels force-stop', async () => {
  await tab('进程')
  await text('u0_a1').click()
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = () =>
      new Promise((resolve) => {
        globalThis.respond = resolve
      })
  })
  try {
    await button('停止应用').click()
    await until(() => app.evaluate(() => !!globalThis.respond))
    await write('ps', '1 10002 u0_a2 10 00:00:00 dev.b\n')
    await app.evaluate(() => globalThis.respond({ response: 0 }))
    await until(async () => !(await panel.getByRole('status').innerText()).includes('正在执行'))
    assert.equal(await read('mutations'), '')
    assert.match(await panel.getByRole('status').innerText(), /进程/)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
      delete globalThis.respond
    })
  }
})
test('late empty device scan cannot invalidate a newer connection', async () => {
  await write('slow-scan')
  await page.evaluate(() => {
    window.oldScan = window.desktop.adb.run('', 'devices').catch(() => null)
  })
  try {
    await until(async () => (await readdir(dir)).includes('scanning'))
    await run('', 'devices')
  } finally {
    await rm(file('scanning'), { force: true })
  }
  await page.evaluate(() => window.oldScan)
  assert.equal((await run('review', 'files', '/sdcard')).rows.length, 2)
})
test('ADB header keeps device management and the offline page keeps wireless setup', async () => {
  const head = page.locator('.adb-head')
  assert.match(await page.locator('.crumb').innerText(), /设备管理$/)
  assert.ok(await head.getByRole('tablist', { name: '设备管理', exact: true }).isVisible())
  assert.ok(await head.getByTitle('ADB 设置', { exact: true }).isVisible())
  assert.ok(await head.getByTitle('设备连接').isVisible())
  assert.equal(await head.getByTitle(/刷新设备|无线连接或配对/).count(), 0)
  await page.getByLabel('选择设备').selectOption('192.168.0.2:5555')
  await page.getByRole('button', { name: '无线连接', exact: true }).click()
  await page.getByRole('dialog', { name: '无线连接' }).waitFor()
  await page.keyboard.press('Escape')
})
test('listed offline wireless devices can disconnect but unknown and USB targets cannot', async () => {
  await page.getByLabel('选择设备').selectOption('192.168.0.2:5555')
  await page.getByTitle('断开无线设备').click()
  await page.locator('.adb-info').waitFor()
  assert.match(await read('commands'), /^disconnect 192\.168\.0\.2:5555$/m)
  await assert.rejects(run('review', 'disconnect'))
  await assert.rejects(run('192.168.0.3:5555', 'disconnect'))
  await assert.rejects(run('192.168.0.2:5555', 'files', '/sdcard'))
})
test('log filtering retains the original package when a PID is reused', async () => {
  await write('ps', '123 10001 u0_a1 10 00:00:00 dev.a\n')
  await tab('日志')
  const pkg = panel.getByPlaceholder('包名', { exact: true })
  const logs = panel.locator('.adb-log .luna-virtual-list-items .luna-logcat-message')
  await pkg.fill('dev.a')
  await logs.first().waitFor()
  const original = await logs.first().innerText()
  await tab('文件')
  await write('ps', '123 10002 u0_a2 10 00:00:00 dev.b\n')
  const fresh = 'after reuse'
  await write('new-log', logPacket(fresh))
  await tab('日志')
  await pkg.fill('dev.b')
  await text(fresh).waitFor()
  assert.deepEqual(await logs.allTextContents(), ['after reuse'])
  await pkg.fill('dev.a')
  await until(async () => (await logs.first().textContent()) === original)
  assert.deepEqual(await logs.allTextContents(), [original])
})
test('unsubmitted file address prevents actions on the old path until committed or reverted', async () => {
  await tab('文件')
  await text('A.txt').click()
  const path = panel.getByLabel('设备路径')
  const edit = () => panel.locator('.luna-path-bar-address').click()
  await edit()
  await path.fill('/sdcard/another')
  await text('A.txt').dispatchEvent('contextmenu', { bubbles: true })
  assert.equal(await page.getByRole('menu').count(), 0)
  await path.press('Escape')
  assert.equal(await path.inputValue(), '/')
  await text('A.txt').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除' }).waitFor()
  await page.keyboard.press('Escape')
  await edit()
  assert.equal(await path.inputValue(), '/')
  assert.doesNotMatch(await read('commands'), /cd '\/sdcard\/another'/)
  await path.fill('/sdcard/another')
  await path.press('Enter')
  await panel.locator('.luna-path-bar-item').filter({ hasText: 'another' }).waitFor()
  await panel.locator('.device-list').click({ button: 'right', position: { x: 260, y: 210 } })
  await page.getByRole('menuitem', { name: '上传' }).waitFor()
  assert.match(await read('commands'), /cd '\/sdcard\/another'/)
})
test('font scale accepts decimal upper bound and rejects malformed or out-of-range input', async () => {
  for (const n of ['2.0', '2.00', '2', '0.5', '1.25']) await run('review', 'font', n)
  assert.equal((await read('mutations')).trim().split('\n').length, 5)
  for (const n of ['0.49', '2.01', '2x', '1e0', '0x1', 'NaN', '1; echo bad', ''])
    await assert.rejects(run('review', 'font', n))
})
test('a device without UID lookup still lists processes but cannot force-stop them', async () => {
  await write('no-uid')
  await tab('进程')
  await text('u0_a1').click()
  assert.equal(await button('停止应用').isDisabled(), true)
})
test('logs received before the initial PID lookup get the first package snapshot', async () => {
  await write('ps', '123 10001 u0_a1 10 00:00:00 dev.a\n')
  await hold(() => tab('日志'))
  const logs = panel.locator('.adb-log .luna-virtual-list-items .luna-logcat-message')
  await logs.first().waitFor()
  await panel.getByPlaceholder('包名', { exact: true }).fill('dev.a')
  await until(async () => (await logs.count()) === 0)
  await release()
  await logs.first().waitFor()
  assert.match(await logs.first().innerText(), /preserved/)
})

test('file quick access loads only the chosen folder and keeps navigation history', async () => {
  await tab('文件')
  await text('A.txt').waitFor()
  const address = panel.getByLabel('设备路径')
  const filter = panel.getByPlaceholder('过滤')
  await filter.fill('A.txt')
  await text('A.txt').click()
  await write('commands')
  await button('快速访问').click()
  await moreItem('下载').waitFor()
  assert.doesNotMatch(await read('commands'), /find \. -mindepth/)
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'hidden' })
  for (const [label, path] of [
    ['下载', '/sdcard/Download'],
    ['相册', '/sdcard/DCIM/Camera'],
    ['截图', '/sdcard/Pictures/Screenshots'],
    ['图片', '/sdcard/Pictures'],
    ['视频', '/sdcard/Movies'],
    ['音乐', '/sdcard/Music'],
    ['文档', '/sdcard/Documents'],
    ['内部存储', '/sdcard'],
    ['Android/data', '/sdcard/Android/data']
  ]) {
    await button('快速访问').click()
    await moreItem(label).click()
    await until(async () => (await address.inputValue()) === path)
    assert.equal(await filter.inputValue(), '')
  }
  assert.doesNotMatch(await read('commands'), /cd '\/sdcard\/DCIM\/Screenshots'/)
  await panel.getByTitle('后退').click()
  await until(async () => (await address.inputValue()) === '/sdcard')
  await panel.getByTitle('前进').click()
  await until(async () => (await address.inputValue()) === '/sdcard/Android/data')
})

test('file quick access tries alternate media folders and preserves the view on access errors', async () => {
  await tab('文件')
  await text('A.txt').waitFor()
  const address = panel.getByLabel('设备路径')
  async function open(label, blocked) {
    await write('unavailable-folder', blocked)
    await button('快速访问').click()
    await moreItem(label).click()
  }
  await open('相册', '/sdcard/DCIM/Camera')
  await until(async () => (await address.inputValue()) === '/sdcard/DCIM')
  await open('截图', '/sdcard/Pictures/Screenshots')
  await until(async () => (await address.inputValue()) === '/sdcard/DCIM/Screenshots')
  await panel.getByPlaceholder('过滤').fill('A.txt')
  await open('Android/data', '/sdcard/Android/data')
  await panel.getByRole('status').filter({ hasText: '目录不存在或无权访问' }).waitFor()
  assert.equal(await address.inputValue(), '/sdcard/DCIM/Screenshots')
  assert.equal(await panel.getByPlaceholder('过滤').inputValue(), 'A.txt')
  await panel.getByTitle('后退').click()
  await until(async () => (await address.inputValue()) === '/sdcard/DCIM')
})

test('file browser opens at root, navigates breadcrumbs, filters and preserves view preferences', async () => {
  await write('listing', '41ed|4096|50|./sdcard\n81b4|10|20|./A.txt\n81b4|12|20|./<stamp> & test.txt\n')
  await tab('文件')
  await text('sdcard').waitFor()
  const names = panel.locator('.luna-icon-list-name-wrapper')
  assert.deepEqual(await names.allTextContents(), ['sdcard', 'A.txt', '<stamp> & test.txt'])
  assert.equal(await panel.locator('stamp').count(), 0)
  assert.equal(await panel.getByLabel('设备路径').inputValue(), '/')
  await panel.getByPlaceholder('过滤').fill('SDC')
  await names.first().dblclick()
  await panel.locator('.luna-path-bar-item').filter({ hasText: 'sdcard' }).waitFor()
  await panel.getByTitle('后退').click()
  await until(async () => (await panel.getByLabel('设备路径').inputValue()) === '/')
  await panel.getByTitle('前进').click()
  await until(async () => (await panel.getByLabel('设备路径').inputValue()) === '/sdcard')
  await text('存储').click()
  await until(async () => (await panel.getByLabel('设备路径').inputValue()) === '/')
  await panel.getByTitle('列表视图').click()
  await text('权限').waitFor()
  await text('A.txt').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '重命名' }).click()
  assert.equal(await dialog().locator('input').inputValue(), 'A.txt')
  await page.keyboard.press('Escape')
  await panel.getByTitle('预览', { exact: true }).click()
  await page.reload()
  await nav('设备管理')
  await page.getByLabel('选择设备').selectOption('review')
  await tab('文件')
  await text('权限').waitFor()
  assert.equal(await panel.getByTitle('预览', { exact: true }).getAttribute('aria-pressed'), 'false')
  await panel.getByTitle('预览', { exact: true }).click()
  await panel.getByTitle('图标视图').click()
})

test('dropped files upload to the current path and the transfer panel tracks completion', async () => {
  await tab('文件')
  await text('A.txt').waitFor()
  await panel.locator('.luna-path-bar-address').click()
  const address = panel.getByLabel('设备路径')
  await address.fill(remote)
  await address.press('Enter')
  await until(async () => (await read('commands')).includes("cd '" + remote + "'"))
  await panel.getByTitle('传输', { exact: true }).click()
  await write('drop1.txt', 'first')
  await write('drop2.txt', 'second')
  await dropFiles(['drop1.txt', 'drop2.txt'])
  await panel.getByText(/上传完成/).waitFor()
  assert.equal(await read('device/drop1.txt'), 'first')
  assert.equal(await read('device/drop2.txt'), 'second')
  const transfers = panel.locator('.device-transfers')
  assert.equal(await transfers.getByText('完成', { exact: true }).count(), 2)
  await panel.getByTitle('后退').click()
  await until(async () => (await address.inputValue()) === '/')
  await transfers.getByRole('button', { name: '打开设备目录 ' + remote + '/drop1.txt' }).click()
  await until(async () => (await address.inputValue()) === remote)
  await panel.getByTitle('传输', { exact: true }).click()
})

test('directory download is exclusive and does not follow nested symlinks', async () => {
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, dir)
  try {
    await write('listing', '81b4|10|20|./one.txt\na1ff|10|20|./link\n')
    await run('review', 'pullFolder', '/sdcard/exported')
    assert.deepEqual(await readdir(file('exported')), ['one.txt'])
    assert.equal(await read('exported/one.txt'), 'downloaded')
    await assert.rejects(run('review', 'pullFolder', '/sdcard/exported'))
  } finally {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, file(source))
  }
})

test('image preview loads from the selected device and releases its media URL', async () => {
  await write(
    'sample.png',
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64'
    )
  )
  await write('listing', '81b4|68|20|./sample.png\n81b4|20|20|./A.txt\n')
  await tab('文件')
  await text('sample.png').click()
  await page.waitForFunction(() => document.querySelector('.device-preview img')?.naturalWidth === 1)
  const url = await panel.locator('.device-preview img').first().getAttribute('src')
  assert.match(url, /^hitools-media:/)
  await text('A.txt').click()
  await panel
    .locator('.device-preview')
    .getByText(/A\.txt/)
    .waitFor()
  assert.equal(await app.evaluate(async ({ net }, url) => (await net.fetch(url)).status, url), 404)
})

test('Windows media preview preserves LF and CRLF bytes in a video range', async () => {
  await write('sample.mp4', Buffer.from([1, 0, 10, 13, 10, 255, 2]))
  const url = await run('review', 'media', '/sample.mp4')
  try {
    const bytes = await app.evaluate(async ({ net }, url) => {
      const res = await net.fetch(url, { headers: { Range: 'bytes=1-5' } })
      return Array.from(new Uint8Array(await res.arrayBuffer()))
    }, url)
    assert.deepEqual(bytes, [0, 10, 13, 10, 255])
  } finally {
    await run('review', 'closeMedia', url)
  }
})

for (const [ext, kind] of [
  ['png', '图片'],
  ['mp4', '视频']
]) {
  test('media preview reports undecodable ' + ext + ' instead of a blank pane', async () => {
    const name = 'sample.' + ext
    await write(name, 'invalid')
    await write('listing', '81b4|7|20|./' + name + '\n')
    await tab('文件')
    await text(name).click()
    await panel
      .locator('.device-preview')
      .getByText('无法预览' + kind, { exact: false })
      .waitFor()
  })
}

test('media preview streams byte ranges and renders PDF, video and audio controls', async () => {
  await write('listing', ['pdf', 'wav', 'webm'].map((ext) => '81b4|1200|20|./sample.' + ext + '\n').join(''))
  const pdf = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({})).toString('base64')
  )
  await write('sample.pdf', Buffer.from(pdf, 'base64'))
  const wave = Buffer.alloc(16044)
  wave.write('RIFF')
  wave.writeUInt32LE(wave.length - 8, 4)
  wave.write('WAVEfmt ', 8)
  wave.writeUInt32LE(16, 16)
  wave.writeUInt16LE(1, 20)
  wave.writeUInt16LE(1, 22)
  wave.writeUInt32LE(8000, 24)
  wave.writeUInt32LE(16000, 28)
  wave.writeUInt16LE(2, 32)
  wave.writeUInt16LE(16, 34)
  wave.write('data', 36)
  wave.writeUInt32LE(16000, 40)
  await write('sample.wav', wave)
  const video = await testVideo('video/webm;codecs=vp8')
  await write('sample.webm', Buffer.from(video))
  await tab('文件')
  await text('sample.pdf').click()
  const iframe = panel.locator('iframe')
  await iframe.waitFor()
  const url = await iframe.getAttribute('src')
  const result = await app.evaluate(async ({ net }, url) => {
    const res = await net.fetch(url, { headers: { Range: 'bytes=1-3' } })
    return [res.status, await res.text()]
  }, url)
  assert.deepEqual(result, [206, 'PDF'])
  await until(async () => page.frames().some((frame) => frame.url().startsWith('chrome-extension://')))
  await text('sample.webm').click()
  await page.waitForFunction(() => document.querySelector('.device-preview video')?.videoWidth > 0)
  await text('sample.wav').click()
  await panel.locator('.luna-music-player').waitFor()
  await panel.locator('.luna-music-visualizer canvas').waitFor()
  await until(async () => (await read('commands')).includes("exec 3< '/sample.wav'"))
})

test('folder uploads preserve nested paths, empty directories and existing targets', async () => {
  await mkdir(file('album/empty'), { recursive: true })
  await mkdir(file('album/photos'))
  await write('album/photos/name with spaces.txt', 'contents')
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, file('album'))
  try {
    await upload()
    assert.deepEqual(await readdir(file('device/album/empty')), [])
    assert.equal(await read('device/album/photos/name with spaces.txt'), 'contents')
    await assert.rejects(upload())
    assert.equal(await read('device/album/photos/name with spaces.txt'), 'contents')
  } finally {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, file(source))
  }
})

test('first visit to Files restores previously completed APK exports', async () => {
  await saveToOutput()
  await tab('应用')
  await text('First').click()
  await runAppAction('导出 APK')
  await panel.getByText(/已保存/).waitFor()
  await tab('文件')
  await text('A.txt').waitFor()
  const toggle = panel.getByTitle('传输', { exact: true })
  if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click()
  const table = panel.getByRole('table', { name: '文件传输' })
  await table.getByRole('button', { name: '在文件夹中显示 ' + file('output') }).waitFor()
  assert.equal(await table.locator('tbody tr').count(), 1)
  await toggle.click()
})
test('compact transfer rows reveal only finished download destinations', async () => {
  await tab('文件')
  await text('A.txt').waitFor()
  const toggle = panel.getByTitle('传输', { exact: true })
  await toggle.click()
  const table = panel.getByRole('table', { name: '文件传输' })
  await app.evaluate(({ shell }) => {
    globalThis.originalReveal = shell.showItemInFolder
    shell.showItemInFolder = (path) => {
      globalThis.revealed = path
    }
  })
  try {
    for (const name of ['d.png', 'e4.png']) {
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath })
      }, file(name))
      await run('review', 'pull', '/sdcard/' + name, '14336')
    }
    await table.getByText('完成', { exact: true }).nth(1).waitFor()
    assert.equal((await table.locator('thead tr').boundingBox()).height, 22)
    assert.deepEqual(
      await table.locator('tbody tr').evaluateAll((rows) => rows.map((row) => row.offsetHeight)),
      [26, 26]
    )
    const reveal = table.getByRole('button', { name: '在文件夹中显示 ' + file('d.png') })
    if (process.env.HITOOLS_SHOTS) {
      if (await page.getByTitle('切换到深色').count()) await page.getByTitle('切换到深色').click()
      await reveal.hover()
      await page.waitForTimeout(300)
      await table.screenshot({ path: 'release/transfer-rows.png', scale: 'css' })
    }
    await reveal.click()
    await until(async () => (await app.evaluate(() => globalThis.revealed)) === file('d.png'))
    await assert.rejects(run('review', 'revealDownload', file('e4.png')), /找不到这条下载记录/)
    await rm(file('e4.png'))
    await table.getByRole('button', { name: '在文件夹中显示 ' + file('e4.png') }).press('Enter')
    await panel.getByText('下载文件已移动或删除').waitFor()
    await saveToOutput()
    await write('local-race')
    await assert.rejects(run('review', 'pull', '/sdcard/failed.txt'))
    await table.getByText('失败', { exact: true }).waitFor()
    assert.equal(await table.getByRole('button').count(), 2)
    assert.equal(await app.evaluate(() => globalThis.revealed), file('d.png'))
  } finally {
    await app.evaluate(({ shell }) => {
      shell.showItemInFolder = globalThis.originalReveal
    })
    await toggle.click()
  }
})

test('long file list stays at the last row with the transfer panel open', async () => {
  const count = 300
  const name = (i) => 'Camera_' + String(i).padStart(4, '0') + '.jpg'
  await write(
    'listing',
    Array.from({ length: count }, (_, i) => '81b4|1500000|1774500000|./' + name(i) + '\n').join('')
  )
  await tab('文件')
  await panel.getByTitle('列表视图').click()
  await panel.getByTitle('传输', { exact: true }).click()
  await saveToOutput()
  await run('review', 'pull', '/sdcard/DCIM/' + name(0), '1500000')
  await panel.locator('.device-transfers').getByText('完成', { exact: true }).waitFor()
  const grid = panel.locator('.device-list .luna-data-grid-data-container')
  await grid.getByText(name(0), { exact: true }).waitFor()
  await delay(200)
  const metrics = await grid.evaluate(async (el) => {
    const samples = []
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
    function measure() {
      const rows = el.querySelectorAll('tr.luna-data-grid-node')
      const last = rows[rows.length - 1]
      return {
        top: el.scrollTop,
        height: el.scrollHeight,
        row: last.offsetHeight,
        last: last.cells[0].textContent,
        gap: Math.round(el.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom)
      }
    }
    // Keep scrolling against the bottom, then observe both the immediate and delayed redraw.
    for (let i = 0; i < 36; i++) {
      if (i < 10) el.scrollTop = el.scrollHeight
      await frame()
      if (i >= 6) samples.push(measure())
    }
    return samples.filter((m, i) => !i || JSON.stringify(m) !== JSON.stringify(samples[i - 1]))
  })
  assert.equal(metrics.at(-1).last, name(count - 1))
  assert.ok(Math.abs(metrics.at(-1).gap) <= 1, JSON.stringify(metrics))
  assert.equal(metrics.length, 1, JSON.stringify(metrics))
  await panel.getByTitle('传输', { exact: true }).click()
  await panel.getByTitle('图标视图').click()
})

const fileRows = ['C.txt', 'A.txt', 'B.txt', 'D.bin']
const batchListing = fileRows.map((name) => '81b4|10|20|1:17:20:20|./' + name + '\n').join('')
const fileMenu = (name) => page.getByRole('menuitem', { name, exact: true })
for (const list of [false, true]) {
  test(
    'file selection supports range, toggle, select all and drag in ' + (list ? 'list' : 'icons'),
    async () => {
      await write('listing', batchListing)
      await tab('文件')
      const area = panel.locator('.device-list')
      const selected = area.locator('[aria-selected=true]')
      const item = (name) => area.getByText(name, { exact: true })
      const view = (list) => panel.getByTitle(list ? '列表视图' : '图标视图').click()
      await view(list)
      if (list) await area.locator('th[data-id=name]').click()
      const first = list ? 'A.txt' : 'C.txt'
      const second = list ? 'B.txt' : 'A.txt'
      const third = list ? 'C.txt' : 'B.txt'
      await item(first).click()
      await item(second).click({ modifiers: ['ControlOrMeta'] })
      assert.equal(await selected.count(), 2)
      await panel
        .locator('.device-preview')
        .getByText(/已选择 2 个文件.*20 B/)
        .waitFor()
      await item(second).click({ modifiers: ['ControlOrMeta'] })
      assert.equal(await selected.count(), 1)
      await item(first).click()
      await item(third).click({ modifiers: ['Shift'] })
      assert.equal(await selected.count(), 3)
      await item(second).click({ button: 'right' })
      await fileMenu('批量下载').waitFor()
      assert.equal(await fileMenu('重命名').count(), 0)
      assert.equal(await selected.count(), 3)
      await page.keyboard.press('Escape')
      await view(!list)
      await item(first).waitFor()
      assert.equal(await selected.count(), 3)
      await view(list)
      await item('D.bin').click({ button: 'right' })
      await fileMenu('重命名').waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await selected.count(), 1)
      await item('C.txt').click()
      await page.keyboard.press('ControlOrMeta+a')
      assert.equal(await selected.count(), 4)
      await page.keyboard.press('Escape')
      assert.equal(await selected.count(), 0)
      const a = await item('C.txt').boundingBox()
      const b = await item('A.txt').boundingBox()
      await page.mouse.move(a.x + 5, a.y + 4)
      await page.mouse.down()
      await page.mouse.move(b.x + 15, b.y + 7, { steps: 5 })
      await page.mouse.up()
      assert.equal(await selected.count(), 2)
      await page.mouse.click(a.x + 10, b.y + 150)
      assert.equal(await selected.count(), 0)
      await page.mouse.move(b.x + 20, b.y + 150)
      await page.mouse.down()
      await page.mouse.move(a.x + 5, a.y + 2, { steps: 6 })
      await page.mouse.up()
      assert.equal(await selected.count(), list ? 4 : 2)
      await panel.getByTitle('刷新', { exact: true }).click()
      await panel.locator('.device-preview').getByText('未选择文件').waitFor()
      assert.equal(await area.locator('.luna-icon-list-selected, .luna-data-grid-selected').count(), 0)
      await item('C.txt').click()
      await page.keyboard.press('ControlOrMeta+a')
      await panel.getByPlaceholder('过滤').fill('.txt')
      await item('D.bin').waitFor({ state: 'detached' })
      assert.equal(await selected.count(), 0)
      await item('C.txt').click()
      await page.keyboard.press('ControlOrMeta+a')
      assert.equal(await selected.count(), 3)
      await view(false)
    }
  )
}

test('file batch actions use the entire selection with one picker or confirmation', async () => {
  await write('listing', batchListing)
  const dest = await mkdtemp(file('batch-'))
  await writeFile(join(dest, 'C.txt'), 'original')
  await app.evaluate(({ dialog, clipboard, BrowserWindow }, dest) => {
    const win = BrowserWindow.getAllWindows()[0]
    globalThis.previous = [dialog.showOpenDialog, dialog.showMessageBox, clipboard.writeText, win.isFocused]
    win.isFocused = () => true
    globalThis.batch = { picks: 0, messages: [] }
    clipboard.writeText = (text) => {
      globalThis.batch.paths = text
    }
    dialog.showOpenDialog = async () => {
      globalThis.batch.picks++
      return { canceled: false, filePaths: [dest] }
    }
    dialog.showMessageBox = async (_, opts) => {
      globalThis.batch.messages.push(opts)
      return { response: globalThis.batch.messages.length === 1 ? 1 : 0 }
    }
  }, dest)
  try {
    await tab('文件')
    const item = (name) => panel.locator('.device-list').getByText(name, { exact: true })
    const action = async (name) => {
      await item('C.txt').click({ button: 'right' })
      await fileMenu(name).click()
    }
    const pair = async () => {
      await item('C.txt').click()
      await item('A.txt').click({ modifiers: ['ControlOrMeta'] })
    }
    await pair()
    await action('复制路径')
    await until(async () => (await app.evaluate(() => globalThis.batch.paths)) === '/C.txt\n/A.txt')
    await action('批量下载')
    await panel
      .getByRole('status')
      .getByText(/失败.*C.txt/)
      .waitFor()
    assert.equal(await readFile(join(dest, 'C.txt'), 'utf8'), 'original')
    assert.equal(await readFile(join(dest, 'A.txt'), 'utf8'), 'downloaded')
    assert.equal(await app.evaluate(() => globalThis.batch.picks), 1)
    await action('批量删除')
    await until(async () => (await app.evaluate(() => globalThis.batch.messages.length)) === 1)
    await until(async () => !(await panel.innerText()).includes('正在执行…'))
    assert.equal(await read('mutations'), '')
    assert.equal(await panel.locator('.device-list [aria-selected=true]').count(), 2)
    await action('批量删除')
    await panel
      .getByRole('status')
      .getByText(/已删除 2/)
      .waitFor()
    const messages = await app.evaluate(() => globalThis.batch.messages)
    assert.equal(messages.length, 2)
    assert.match(messages[1].message, /C.txt/)
    assert.match(messages[1].message, /A.txt/)
    assert.equal(messages[1].defaultId, 1)
    assert.equal((await read('mutations')).trim(), 'rm /C.txt\nrm /A.txt')
  } finally {
    await app.evaluate(({ dialog, clipboard, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      ;[dialog.showOpenDialog, dialog.showMessageBox, clipboard.writeText, win.isFocused] =
        globalThis.previous
      delete globalThis.previous
      delete globalThis.batch
    })
  }
})

test('file selection spans offscreen rows, then clears when entering a folder', async () => {
  const rows = Array.from({ length: 160 }, (_, i) => '81b4|10|20|./item' + i + '.txt\n')
  await write('listing', '41ed|4096|50|./Docs\n' + rows.join(''))
  await tab('文件')
  await panel.getByTitle('列表视图').click()
  const grid = panel.locator('.device-list .luna-data-grid-data-container')
  await grid.getByText('Docs', { exact: true }).click()
  await grid.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await grid.getByText('item159.txt').click({ modifiers: ['Shift'] })
  await panel
    .locator('.device-preview')
    .getByText(/1 个文件夹、160 个文件.*1.6 KiB/)
    .waitFor()
  await grid.evaluate((el) => (el.scrollTop = 0))
  await grid.locator('[aria-selected=true]').getByText('Docs', { exact: true }).dblclick()
  await panel.locator('.luna-path-bar-item').filter({ hasText: 'Docs' }).waitFor()
  assert.equal(await grid.locator('[aria-selected=true]').count(), 0)
  await panel.getByTitle('图标视图').click()
})

test('file batch deletion rechecks every target after confirmation and rejects invalid paths', async () => {
  const remove = (names) =>
    page.evaluate(
      (names) =>
        window.desktop.adb.runFiles(
          'review',
          'delete',
          '/',
          names.map((name) => ({ name, dir: false, bytes: 10, version: '81b4|10|20|1:17:20:20' }))
        ),
      names
    )
  await assert.rejects(remove(['A.txt', '../B.txt']), /文件名/)
  await assert.rejects(remove(['A.txt', 'A.txt']), /无效/)
  await duringConfirmation('replaced', () =>
    assert.rejects(remove(['A.txt', 'B.txt']), /失败 2 项.*文件已变化/)
  )
  assert.equal(await read('mutations'), '')
  assert.doesNotMatch(await read('commands'), /rm -r /)
})

test('file batch download publishes a folder and the following file with separate transfer records', async () => {
  const dest = await mkdtemp(file('mixed-'))
  await app.evaluate(({ dialog }, dest) => {
    globalThis.oldOpen = dialog.showOpenDialog
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dest] })
  }, dest)
  try {
    await write('listing', '81b4|10|20|./inside.txt\n')
    await page.evaluate(() =>
      window.desktop.adb.runFiles('review', 'download', '/sdcard', [
        { name: 'Docs', dir: true, bytes: 4096 },
        { name: 'after.txt', dir: false, bytes: 10 }
      ])
    )
    assert.equal(await readFile(join(dest, 'Docs', 'inside.txt'), 'utf8'), 'downloaded')
    assert.equal(await readFile(join(dest, 'after.txt'), 'utf8'), 'downloaded')
    const transfers = await run('review', 'transfers')
    for (const path of ['Docs/inside.txt', 'after.txt'])
      assert.equal(transfers.find((t) => t.destination === join(dest, path))?.status, '完成')
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = globalThis.oldOpen
      delete globalThis.oldOpen
    })
  }
})

test('file sort arrow follows the active column and direction', async () => {
  await write('listing', '81b4|1024|180|./B.jpg\n81a4|512|100|./A.txt\n')
  await tab('文件')
  await panel.getByTitle('列表视图').click()
  const grid = panel.locator('.device-list .luna-data-grid')
  if (process.env.HITOOLS_SHOTS && (await page.getByTitle('切换到深色').count())) {
    await page.getByTitle('切换到深色').click()
  }
  const first = grid.locator('tr.luna-data-grid-node td:first-child').first()
  await first.waitFor()
  const headers = grid.locator('th.luna-data-grid-sortable')
  const visible = grid.locator('th [class*="icon-caret-"]:visible')
  assert.equal(await headers.count(), 5)
  for (const column of ['name', 'mode', 'mtime', 'type', 'size']) {
    const header = grid.locator('th[data-id="' + column + '"]')
    for (const direction of ['up', 'down']) {
      await header.click()
      const arrow = header.locator('.luna-data-grid-icon-caret-' + direction)
      await arrow.waitFor()
      assert.equal(await visible.count(), 1)
      const cell = await header.boundingBox()
      const icon = await arrow.boundingBox()
      const inset = cell.x + cell.width - icon.x - icon.width
      assert.ok(inset >= 0 && inset <= 8, column + ' arrow is outside the active header')
      assert.ok(Math.abs(icon.y + icon.height / 2 - cell.y - cell.height / 2) <= 1)
      if (column === 'name') {
        await until(async () => (await first.innerText()) === (direction === 'up' ? 'A.txt' : 'B.jpg'))
        if (process.env.HITOOLS_SHOTS)
          await grid
            .locator('.luna-data-grid-header-container')
            .screenshot({ path: 'release/sort-' + direction + '.png', scale: 'css' })
      }
    }
  }
  await panel.getByTitle('图标视图').click()
})

test('applications show 50 at a time and restrict operations until the Android user is verified', async () => {
  const rows = Array.from(
    { length: 50 },
    (_, i) =>
      'APP ' +
      JSON.stringify({
        id: 'dev.row' + i,
        key: 'rev' + i,
        label: 'Item ' + i,
        enabled: true,
        system: false,
        icon: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XwN6AAAAAElFTkSuQmCC'
      })
  )
  await write('packages', rows.join('\n') + '\n')
  try {
    await hold(() => tab('应用'))
    await text('Item 0').waitFor()
    assert.equal(await panel.locator('.luna-icon-list-item').count(), 50)
    assert.equal(await button('安装 APK').isDisabled(), true)
    await tab('概览')
    await tab('应用')
    await text('Item 0').click()
    await runAppAction('应用信息')
    await dialog().getByText('dev.row0').waitFor()
    await page.keyboard.press('Escape')
    await checkAppAction('卸载', 'disabled')
  } finally {
    await release()
  }
  await text('Last').waitFor()
  assert.equal((await read('commands')).match(/^query 0 user$/gm)?.length, 1)
  await button('刷新').click()
  await until(async () => (await read('known-keys')).includes('rev49'))
  await text('Last').waitFor()
  await write('user', '10')
  await button('刷新').click()
  await panel
    .getByRole('status')
    .getByText(/用户 10/)
    .waitFor()
  assert.equal((await read('known-keys')).trim(), '')
})
async function appTool(name) {
  await tab('应用')
  await text('First').click({ button: 'right' })
  await moreItem(name).click()
}

test('app tools scope settings, logs, performance and both folders to the chosen app', async () => {
  await processFixture()
  await appTool('打开应用设置')
  await until(async () =>
    (await read('mutations')).includes('android.settings.APPLICATION_DETAILS_SETTINGS -d package:dev.a')
  )
  await appTool('查看应用日志')
  await until(async () => (await panel.getByPlaceholder('包名', { exact: true }).inputValue()) === 'dev.a')
  assert.equal(await panel.getByPlaceholder('PID').inputValue(), '')
  await appTool('查看应用性能')
  await panel.getByLabel('dev.a · 应用合计（2 个进程） · CPU 16%').waitFor()
  for (const [label, path] of [
    ['应用数据', '/data/data/dev.a'],
    ['外部存储', '/sdcard/Android/data/dev.a']
  ]) {
    await appTool('打开应用目录')
    await dialog()
      .getByRole('button', { name: new RegExp(label) })
      .click()
    await until(async () => (await panel.getByLabel('设备路径').inputValue()) === path)
  }
})

test('app tools log filter excludes lookalikes and the same app on another Android profile', async () => {
  await write(
    'ps',
    '42 10001 u0_a1 2048 00:00:12 dev.a:service\n43 1010001 u10_a1 2048 00:00:12 dev.a\n44 10002 u0_a2 1024 00:00:20 dev.abc\n'
  )
  await write(
    'initial-log',
    Buffer.concat([
      logPacket('wanted', { pid: 42 }),
      logPacket('other user', { pid: 43 }),
      logPacket('other app', { pid: 44 })
    ])
  )
  await appTool('查看应用日志')
  const messages = panel.locator('.luna-virtual-list-items .luna-logcat-message')
  await messages.first().waitFor()
  assert.deepEqual(await messages.allTextContents(), ['wanted'])
  await panel.getByPlaceholder('包名', { exact: true }).clear()
  await until(async () => (await messages.count()) === 3)
})

test('app tools report an unresolved link even when am returns exit code zero', async () => {
  await tab('应用')
  await text('First').waitFor()
  await assert.rejects(
    run('review', 'deepLink', JSON.stringify(['dev.a', 'demo://unresolved']), '0'),
    /unable to resolve/
  )
})

test('app tools read back permission changes and reject unlisted or fixed permissions', async () => {
  await tab('应用')
  await text('First').click()
  await runAppAction('应用权限管理')
  await dialog().getByText('android.permission.CAMERA').waitFor()
  await dialog().getByRole('button', { name: '授权', exact: true }).click()
  await dialog().getByRole('button', { name: '撤销', exact: true }).click()
  await dialog().getByRole('button', { name: '授权', exact: true }).waitFor()
  for (const name of ['android.permission.INTERNET', 'android.permission.READ_CONTACTS']) {
    await assert.rejects(run('review', 'grantPermission', JSON.stringify(['dev.a', name]), '0'))
  }
  assert.deepEqual((await read('mutations')).trim().split('\n'), [
    'pm grant --user 0 dev.a android.permission.CAMERA',
    'pm revoke --user 0 dev.a android.permission.CAMERA'
  ])
  await write('ignore-change')
  await dialog().getByRole('button', { name: '授权', exact: true }).click()
  await dialog()
    .getByText(/未生效/)
    .waitFor()
  await write('user', '10')
  await assert.rejects(
    run('review', 'grantPermission', JSON.stringify(['dev.a', 'android.permission.CAMERA']), '0'),
    /用户已切换/
  )
})

test('app tools require a callable activity and restrict deep links to the selected package', async () => {
  await appTool('Activity 管理')
  await dialog().getByText('dev.a.Main').waitFor()
  assert.equal(await dialog().getByText('dev.a.Private').count(), 0)
  await dialog().getByRole('button', { name: '启动', exact: true }).click()
  await until(async () => (await read('mutations')).includes("-n 'dev.a/dev.a.Main'"))
  await page.keyboard.press('Escape')
  for (const name of ['dev.a.Private', 'dev.a.Disabled', 'dev.a.Protected', 'dev.b.Main']) {
    await assert.rejects(run('review', 'startActivity', JSON.stringify(['dev.a', name]), '0'))
  }
  await appTool('Deep Link 调试')
  await dialog().getByRole('textbox').fill('no scheme')
  await dialog().getByRole('button', { name: '打开链接' }).click()
  await dialog()
    .getByText(/有效的 URI/)
    .waitFor()
  await dialog().getByRole('textbox').fill("demo://test?x=1&y=a'b")
  await dialog().getByRole('button', { name: '打开链接' }).click()
  await until(async () => (await read('mutations')).includes('android.intent.action.VIEW'))
  const calls = (await read('mutations')).trim().split('\n')
  assert.equal(calls.length, 2)
  assert.ok(calls[1].includes("-d 'demo://test?x=1&y=a'\\''b' -p dev.a"))
})

test('app tools install options apply to dropped APKS as a single install and clean temporary copies', async () => {
  const { ZipFile } = await import('yazl')
  const { buffer } = await import('node:stream/consumers')
  const zip = new ZipFile()
  zip.addBuffer(Buffer.from('base'), 'base.apk')
  zip.addBuffer(Buffer.from('split'), 'split_config.zh.apk')
  zip.end()
  await write('set.apks', await buffer(zip.outputStream))
  await tab('应用')
  await text('First').waitFor()
  await button('安装选项').click()
  await dialog().getByLabel('覆盖安装', { exact: true }).uncheck()
  await dialog().getByLabel('允许测试包', { exact: true }).check()
  await dialog().getByRole('button', { name: '确定' }).click()
  await dropFiles(['set.apks'])
  await panel.getByText(/安装成功/).waitFor()
  const line = (await read('commands')).split('\n').find((x) => x.startsWith('install-multiple '))
  assert.match(line, /^install-multiple -R -t --user 0 .*\.apk .*\.apk$/)
  for (const path of line.split(' ').slice(-2)) await assert.rejects(readFile(path), { code: 'ENOENT' })
})

test('single app actions open by right click or keyboard without duplicate toolbar controls', async () => {
  await freezePair()
  await tab('应用')
  await text('Last').waitFor()
  const actions = (buttons) => buttons.map((button) => [button.textContent.trim(), button.disabled])
  for (const view of ['图标视图', '列表视图']) {
    await panel.getByTitle(view).click()
    assert.equal(await panel.locator('.adb-bar').count(), 1)
    for (const label of ['Last', 'Off', 'Ice']) {
      await text(label).click({ button: 'right' })
      await page.getByRole('menu').waitFor()
      assert.equal(await panel.locator('.adb-bar').count(), 1)
      const context = await page.getByRole('menuitem').evaluateAll(actions)
      await page.keyboard.press('Escape')
      assert.equal(await button('应用工具').count(), 0)
      await panel.locator('.package-icons, .package-list .luna-data-grid').press('Shift+F10')
      await moreItem('应用信息').waitFor()
      assert.deepEqual(await page.getByRole('menuitem').evaluateAll(actions), context, view + ' ' + label)
      assert.deepEqual(context, [
        ['应用信息', false],
        ['复制包名', false],
        [label === 'Ice' ? '解冻并启动' : '启动', label === 'Off'],
        ['停止', false],
        ...(label === 'Ice' ? [] : [[label === 'Off' ? '启用' : '禁用', false]]),
        ['清除数据', false],
        ['分析应用', false],
        ['导出 APK', false],
        ['应用权限管理', false],
        ['打开应用设置', false],
        ['打开应用目录', false],
        ['查看应用日志', false],
        ['查看应用性能', false],
        ['Activity 管理', false],
        ['Deep Link 调试', label !== 'Last'],
        ['卸载', false]
      ])
      await page.keyboard.press('Escape')
    }
  }
})
test('application menus copy just the targeted package or one package per line', async () => {
  await tab('应用')
  await text('First').waitFor()
  await app.evaluate(({ clipboard, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    globalThis.restoreAppCopy = [clipboard.writeText, win.isFocused]
    win.isFocused = () => true
    clipboard.writeText = (value) => {
      globalThis.appCopy = value
    }
  })
  try {
    for (const view of ['图标视图', '列表视图']) {
      await panel.getByTitle(view).click()
      await text('First').click()
      await text('Second').click({ button: 'right' })
      await moreItem('复制包名').click()
      await until(async () => (await app.evaluate(() => globalThis.appCopy)) === 'dev.b')
      await text('First').click({ modifiers: ['ControlOrMeta'] })
      await text('Second').click({ button: 'right' })
      await moreItem('复制选中包名（2）').click()
      await until(async () => (await app.evaluate(() => globalThis.appCopy)) === 'dev.b\ndev.a')
    }
  } finally {
    await app.evaluate(({ clipboard, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      ;[clipboard.writeText, win.isFocused] = globalThis.restoreAppCopy
      delete globalThis.restoreAppCopy
      delete globalThis.appCopy
    })
  }
})
test('right clicking inside a selection offers batch actions, outside it targets just that app', async () => {
  await freezePair()
  await tab('应用')
  await text('Last').waitFor()
  for (const view of ['图标视图', '列表视图']) {
    await panel.getByTitle(view).click()
    await text('Last').click()
    await text('Off').click({ modifiers: ['ControlOrMeta'] })
    await text('Last').click({ button: 'right' })
    await moreItem('复制选中包名（2）').waitFor()
    assert.equal(await panel.locator('.adb-bar').count(), 1)
    const batch = await page.getByRole('menuitem').allTextContents()
    assert.deepEqual(batch, ['复制选中包名（2）', '启动', '停止', '禁用', '启用', '清除数据', '导出 APK', '卸载'])
    await page.keyboard.press('Escape')
    assert.equal(await button('应用工具').count(), 0)
    await panel.locator('.package-icons, .package-list .luna-data-grid').press('ContextMenu')
    await moreItem('复制选中包名（2）').waitFor()
    assert.deepEqual(await page.getByRole('menuitem').allTextContents(), batch)
    await page.keyboard.press('Escape')
    await text('Ice').click({ button: 'right' })
    await moreItem('应用信息').click()
    await dialog().getByText('dev.a', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
  }
})
test('applications zoom, launch on double click and remember grid size, system filter and table columns', async () => {
  await tab('应用')
  const fallback = panel.locator('.luna-icon-list-icon img').first()
  await fallback.evaluate((img) => img.decode())
  assert.ok(await fallback.evaluate((img) => img.naturalWidth > 0))
  const toolbar = panel.locator('.adb-bar').first()
  const zoomIn = toolbar.getByTitle('放大图标')
  const zoomOut = toolbar.getByTitle('缩小图标')
  assert.deepEqual(
    await toolbar
      .locator('button[title]')
      .evaluateAll((buttons) => buttons.slice(-4).map((button) => button.title)),
    ['放大图标', '缩小图标', '列表视图', '图标视图']
  )
  if (process.env.HITOOLS_SHOTS) await toolbar.screenshot({ path: 'release/zoom-toolbar.png', scale: 'css' })
  await zoomIn.click()
  const width = () =>
    panel
      .locator('.luna-icon-list-icon img')
      .first()
      .evaluate((el) => el.clientWidth)
  await until(async () => (await width()) === 58)
  await zoomOut.click()
  await until(async () => (await width()) === 46)
  await page.keyboard.press('ControlOrMeta+0')
  await until(async () => (await width()) === 48)
  await zoomIn.click()
  await until(async () => (await width()) === 58)
  await text('First').dblclick()
  await until(async () => (await read('mutations')).includes('am start'))
  await delay(300)
  assert.equal(await dialog().count(), 0)
  assert.equal((await read('mutations')).trim().split('\n').length, 1)
  await panel.getByLabel('系统应用').check()
  await text('First').waitFor()
  await panel.getByTitle('列表视图').click()
  assert.ok(await zoomIn.isDisabled())
  assert.ok(await zoomOut.isDisabled())
  await text('名称').click()
  await text('名称').click()
  await panel.locator('th .luna-data-grid-icon-caret-down:visible').waitFor()
  await until(async () =>
    (await panel.locator('tr.luna-data-grid-node').first().innerText()).includes('Second')
  )
  await text('包名').click({ button: 'right' })
  await page.locator('.luna-menu').getByText('数据大小', { exact: true }).click()
  await text('数据大小').waitFor()
  await text('dev.a').click()
  await runAppAction('应用信息')
  await dialog().getByText('dev.a').waitFor()
  await page.keyboard.press('Escape')
  await page.reload()
  await nav('设备管理')
  await page.getByLabel('选择设备').selectOption('review')
  await tab('应用')
  await text('数据大小').waitFor()
  assert.equal(await panel.getByLabel('系统应用').isChecked(), true)
  await panel.getByTitle('图标视图').click()
  await text('First').waitFor()
  assert.equal(await width(), 58)
  await panel.getByPlaceholder('过滤名称或包名').fill('dev.b')
  await text('Second').waitFor()
  assert.equal(await text('First').count(), 0)
})
test('applications install only dropped APK files in order with an explicit user', async () => {
  await write('one.apk', 'one')
  await write('two.APK', 'two')
  await tab('应用')
  await text('First').waitFor()
  await dropFiles(['one.apk', source, 'two.APK'])
  await panel.getByText(/已安装 2/).waitFor()
  // Installation schedules an inventory refresh. Finish it before the next test resets the ADB log.
  await until(async () => (await read('commands')).match(/^query 0 (user|all)$/gm)?.length === 2)
  await until(() => button('安装 APK').isEnabled())
  const commands = (await read('commands')).split('\n').filter((cmd) => cmd.startsWith('install '))
  assert.deepEqual(
    commands,
    ['one.apk', 'two.APK'].map((name) => 'install -r --user 0 ' + file(name))
  )
})

test('applications keep the service and scroll position, with no rescan on tab return', async () => {
  const rows = Array.from(
    { length: 120 },
    (_, i) => 'APP ' + JSON.stringify({ id: 'dev.row' + i, label: 'Item ' + i, enabled: true, system: false })
  )
  await write('packages', rows.join('\n') + '\n')
  await tab('应用')
  await text('Last').waitFor()
  const grid = panel.locator('.luna-icon-list')
  await grid.evaluate((el) => (el.scrollTop = 250))
  const before = await read('commands')
  await tab('概览')
  await tab('应用')
  await until(
    async () =>
      (await read('commands')).split('am get-current-user').length >
      before.split('am get-current-user').length
  )
  assert.equal(await grid.evaluate((el) => el.scrollTop), 250)
  assert.equal((await read('commands')).match(/^query /gm)?.length, 1)
  await button('刷新').click()
  await until(async () => (await read('commands')).match(/^query /gm)?.length === 2)
  await text('Last').waitFor()
  const commands = await read('commands')
  assert.equal(commands.match(/app_process/g)?.length, 1)
  assert.equal(commands.match(/push .*\.dex/g)?.length, 1)
  assert.equal(commands.match(/dumpsys diskstats/g)?.length, 2)
})
test('applications detect an Android user change on return and isolate owner storage', async () => {
  await tab('应用')
  await text('First').waitFor()
  await panel.getByTitle('列表视图').click()
  await panel.getByRole('cell', { name: '10M', exact: true }).waitFor()
  await text('dev.a').click({ button: 'right' })
  await page.keyboard.press('Escape')
  await tab('概览')
  await write('user', '10')
  await tab('应用')
  await panel
    .getByRole('status')
    .getByText(/用户 10/)
    .waitFor()
  await text('dev.b').waitFor()
  assert.equal(await text('10M').count(), 0)
  assert.equal(await selectedApps().count(), 0)
  const commands = await read('commands')
  assert.equal(commands.match(/dumpsys diskstats/g)?.length, 1)
  assert.match(commands, /query 10 user/)
})
test('applications fall back when the service exits and reconnect on refresh', async () => {
  await write('service-error')
  await tab('应用')
  await text('dev.a').waitFor()
  await rm(file('service-error'))
  await button('刷新').click()
  await text('First').waitFor()
  assert.equal((await read('commands')).match(/app_process/g)?.length, 2)
})

test('application grid and sorted list select without opening details and support multiple selections', async () => {
  const rows = Array.from(
    { length: 12 },
    (_, i) => 'APP ' + JSON.stringify({ id: 'dev.item' + i, label: 'App ' + i, enabled: true, system: false })
  )
  await write('packages', rows.join('\n') + '\n')
  await tab('应用')
  await text('Last').waitFor()
  if (process.env.HITOOLS_SHOTS && (await page.getByTitle('切换到深色').count())) {
    await page.getByTitle('切换到深色').click()
  }
  const mods = { modifiers: ['ControlOrMeta'] }
  const range = { modifiers: ['Shift'] }
  const status = panel.getByRole('status')
  const icons = panel.locator('.luna-icon-list-item[aria-selected=true]')
  const selected = panel.locator('tr.luna-data-grid-selected')
  const shot = async (name) => {
    if (process.env.HITOOLS_SHOTS)
      await panel.screenshot({ path: 'release/selection-' + name + '.png', scale: 'css' })
  }
  await text('App 1').click()
  await delay(320)
  assert.equal(await dialog().count(), 0)
  assert.equal(await icons.count(), 1)
  assert.equal(await icons.first().evaluate((el) => getComputedStyle(el, '::after').content), 'none')
  await text('App 1').click()
  assert.equal(await icons.count(), 0)
  await page.keyboard.press('Shift+F10')
  assert.equal(await page.getByRole('menu').count(), 0)
  await text('App 1').click()
  assert.equal(await icons.count(), 1)
  await text('App 4').click(mods)
  assert.equal(await icons.count(), 2)
  await status.getByText(/已选中 2 个应用/).waitFor()
  await checkAppAction('卸载', 'enabled')
  await checkAppAction('应用信息', 'absent')
  await text('App 4').click(mods)
  assert.equal(await icons.count(), 1)
  await text('App 3').click(range)
  assert.equal(await icons.count(), 3)
  await text('App 6').click(mods)
  await shot('icons')
  await text('App 2').click()
  assert.deepEqual(await icons.allTextContents().then((labels) => labels.map((label) => label.trim())), [
    'App 1',
    'App 3',
    'App 6'
  ])
  await text('App 2').click(mods)
  await text('App 2').click({ button: 'right' })
  await page.getByRole('menuitem', { name: /复制选中包名（4）/ }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+a')
  await until(async () => (await icons.count()) === 13)
  await page.keyboard.press('Escape')
  assert.equal(await icons.count(), 0)
  await text('App 2').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '应用信息' }).click()
  await dialog().getByText('dev.item2', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await panel.getByTitle('列表视图').click()
  await text('名称').click()
  await text('名称').click()
  await until(async () =>
    (await panel.locator('tr.luna-data-grid-node').first().innerText()).includes('Last')
  )
  await text('App 9').click()
  await delay(320)
  assert.equal(await dialog().count(), 0)
  await text('App 9').click()
  assert.equal(await selected.count(), 0)
  await page.keyboard.press('Shift+F10')
  assert.equal(await page.getByRole('menu').count(), 0)
  await text('App 9').click()
  await text('App 7').click(range)
  assert.equal(await selected.count(), 3)
  await text('App 3').click(mods)
  assert.equal(await selected.count(), 4)
  await status.getByText(/已选中 4 个应用/).waitFor()
  await shot('list')
  await text('App 8').click()
  await delay(250)
  assert.deepEqual(await selected.locator('td:first-child').allInnerTexts(), ['App 9', 'App 7', 'App 3'])
  await text('App 8').click(mods)
  await text('App 7').click({ button: 'right' })
  await page.getByRole('menuitem', { name: /复制选中包名（4）/ }).waitFor()
  await page.keyboard.press('Escape')
  await text('App 3').click(mods)
  assert.equal(await selected.count(), 3)
  await panel.getByPlaceholder('过滤名称或包名').fill('dev.item9')
  await until(async () => (await selected.count()) === 1)
  await runAppAction('应用信息')
  await dialog().getByText('dev.item9', { exact: true }).waitFor()
  assert.equal(await read('mutations'), '')
})

for (const list of [false, true]) {
  test('application drag selection follows visible order and supports batch actions in ' + (list ? 'list' : 'icons'), async () => {
    await freezePair()
    await tab('应用')
    await text('Last').waitFor()
    if (list) {
      await panel.getByTitle('列表视图').click()
      await panel.locator('th[data-id=label]').click()
      await until(async () => (await panel.locator('tr.luna-data-grid-node').nth(1).innerText()).includes('Last'))
    }
    const rows = panel.locator(list ? 'tr.luna-data-grid-node' : '.luna-icon-list-item')
    const selected = panel.locator(list ? 'tr.luna-data-grid-selected' : '.luna-icon-list-item[aria-selected=true]')
    const first = await rows.first().boundingBox()
    const second = await rows.nth(1).boundingBox()
    const third = await rows.nth(2).boundingBox()
    const drag = async (from, to) => {
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(to.x, to.y, { steps: 5 })
      await panel.locator('.device-selection-box').waitFor()
      await page.mouse.up()
      assert.equal(await panel.locator('.device-selection-box').count(), 0)
    }
    await drag({ x: first.x + 5, y: first.y + 3 }, { x: second.x + 24, y: second.y + 12 })
    assert.equal(await selected.count(), 2)
    await rows.nth(1).click({ button: 'right' })
    await moreItem('复制选中包名（2）').waitFor()
    assert.equal(await moreItem('应用信息').count(), 0)
    assert.equal(await moreItem('禁用').count(), list ? 1 : 0)
    await page.keyboard.press('Escape')
    await page.keyboard.down('Shift')
    try {
      await drag({ x: third.x + 40, y: third.y + 13 }, { x: third.x + 10, y: third.y + 3 })
    } finally {
      await page.keyboard.up('Shift')
    }
    assert.equal(await selected.count(), 3)
    await page.keyboard.press('Escape')
    assert.equal(await selected.count(), 0)
    await drag({ x: second.x + 30, y: third.y + third.height + 30 }, { x: second.x + 5, y: second.y + 2 })
    assert.equal(await selected.count(), list ? 2 : 1)
    await rows.first().click()
    assert.equal(await selected.count(), 1)
    assert.equal(await read('mutations'), '')
  })
}

test('application drag scrolls at the edge and Escape cancels even before mouseup', async () => {
  const rows = Array.from(
    { length: 150 },
    (_, i) => 'APP ' + JSON.stringify({ id: 'dev.row' + i, label: 'Item ' + i, enabled: true })
  )
  await write('packages', rows.join('\n') + '\n')
  await tab('应用')
  await text('Last').waitFor()
  for (const list of [false, true]) {
    if (list) await panel.getByTitle('列表视图').click()
    const area = panel.locator(list ? '.luna-data-grid-data-container' : '.luna-icon-list')
    const bounds = await area.boundingBox()
    const first = await text('Item 0').boundingBox()
    await page.mouse.move(first.x + 5, first.y + 3)
    await page.mouse.down()
    try {
      await page.mouse.move(bounds.x + bounds.width - 25, bounds.y + bounds.height - 4)
      await until(async () => (await area.evaluate((el) => el.scrollTop)) > 160)
      await panel.getByRole('status').getByText(/已选中 \d+ 个应用/).waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await panel.locator('.device-selection-box').count(), 0)
    } finally {
      await page.mouse.up()
    }
    assert.equal(await selectedApps().count(), 0)
  }
})

test('application list double click still launches exactly once', async () => {
  await tab('应用')
  await text('First').waitFor()
  await panel.getByTitle('列表视图').click()
  await text('dev.a').dblclick()
  await until(async () => (await read('mutations')).includes('am start'))
  await delay(300)
  assert.equal((await read('mutations')).trim().split('\n').length, 1)
  assert.equal(await dialog().count(), 0)
})

async function selectPair() {
  await tab('应用')
  await text('First').click()
  await text('Second').click({ modifiers: ['ControlOrMeta'] })
  await panel
    .getByRole('status')
    .getByText(/已选中 2 个应用/)
    .waitFor()
}
test('opening Processes during a batch cannot invalidate the confirmed application list', async () => {
  await selectPair()
  await write('delay-action')
  try {
    await runAppAction('停止')
    await until(async () => (await readdir(dir)).includes('doing'))
    await tab('进程')
    await text('First').waitFor()
    assert.match(await read('commands'), /query 0 all/)
  } finally {
    await rm(file('delay-action'), { force: true })
  }
  await tab('应用')
  await panel.getByText(/强制停止成功 2 \/ 2/).waitFor()
  assert.deepEqual((await read('mutations')).trim().split('\n'), [
    'am force-stop --user 0 dev.a',
    'am force-stop --user 0 dev.b'
  ])
})
test('batch context menu runs launch, stop, disable, enable, clear and uninstall on the selected Android user', async () => {
  await write('user', '10')
  await selectPair()
  await checkAppAction('应用信息', 'absent')
  for (const [name, status] of [
    ['启动', '启动'],
    ['停止', '强制停止'],
    ['禁用', '禁用'],
    ['启用', '启用'],
    ['清除数据', '清除数据'],
    ['卸载', '卸载']
  ]) {
    await text('First').click({ button: 'right' })
    await moreItem(name).click()
    await panel
      .getByRole('status')
      .getByText(new RegExp(status + '成功 2 / 2'))
      .waitFor()
    if (name === '禁用') await checkAppAction('启动', 'disabled')
  }
  const commands = (await read('mutations')).trim().split('\n')
  assert.equal(commands.length, 12)
  for (const pkg of ['dev.a', 'dev.b']) {
    assert.ok(commands.some((cmd) => cmd.startsWith('am start --user 10 ') && cmd.includes(pkg + '/.Main')))
    for (const cmd of ['am force-stop', 'pm disable-user', 'pm enable', 'pm clear', 'pm uninstall']) {
      assert.ok(commands.includes(cmd + ' --user 10 ' + pkg))
    }
  }
  assert.equal(await panel.locator('.luna-icon-list-item').count(), 0)
})
test('batch confirmation lists targets once, cancellation and unknown packages cannot mutate devices', async () => {
  await selectPair()
  await app.evaluate(({ dialog }) => {
    globalThis.confirmations = []
    dialog.showMessageBox = async (_, opts) => {
      globalThis.confirmations.push(opts)
      return { response: 1 }
    }
  })
  try {
    await text('Second').click({ button: 'right' })
    await moreItem('卸载').click()
    await until(async () => await app.evaluate(() => globalThis.confirmations.length === 1))
    const [opts] = await app.evaluate(() => globalThis.confirmations)
    assert.match(opts.detail, /dev\.a/)
    assert.match(opts.detail, /dev\.b/)
    assert.equal(opts.defaultId, 1)
    await until(() => button('刷新').isEnabled())
    await assert.rejects(
      page.evaluate(() =>
        window.desktop.adb.runPackages('review', '0', 'uninstall', ['dev.a', 'dev.unknown'])
      )
    )
    assert.equal(await read('mutations'), '')
    assert.equal(await app.evaluate(() => globalThis.confirmations.length), 1)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
      delete globalThis.confirmations
    })
  }
})
test('batch stops before the next app when the Android user changes', async () => {
  await write('switch-after-first')
  await selectPair()
  await runAppAction('清除数据')
  await dialog()
    .getByText(/已中止剩余 1 项操作/)
    .waitFor()
  assert.equal((await read('mutations')).trim(), 'pm clear --user 0 dev.a')
  await page.keyboard.press('Escape')
  await until(async () => (await read('commands')).includes('query 10 user'))
  await text('First').waitFor()
  assert.equal(await selectedApps().count(), 0)
})
test('batch reports a failed package and still processes the others, preserving mixed states', async () => {
  await write('fail-first')
  await selectPair()
  await runAppAction('禁用')
  await dialog()
    .getByText(/dev.a.*protected/)
    .waitFor()
  await page.keyboard.press('Escape')
  await checkAppAction('启用', 'enabled')
  await checkAppAction('禁用', 'enabled')
  await runAppAction('启用')
  await panel
    .getByRole('status')
    .getByText(/启用成功 1 \/ 1 个应用，跳过 1 个/)
    .waitFor()
  assert.equal(
    (await read('mutations')).trim(),
    'pm disable-user --user 0 dev.a\npm disable-user --user 0 dev.b\npm enable --user 0 dev.b'
  )
})
test('batch APK export chooses one directory and keeps an existing file', async () => {
  await selectPair()
  await write('First-dev.a-1.0.apk', 'original apk')
  await app.evaluate(({ dialog }, dir) => {
    globalThis.oldOpen = dialog.showOpenDialog
    globalThis.folders = 0
    dialog.showOpenDialog = async () => {
      globalThis.folders++
      return { canceled: false, filePaths: [dir] }
    }
  }, dir)
  try {
    await runAppAction('导出 APK')
    await dialog()
      .getByText(/dev.a.*已保留原文件/)
      .waitFor()
    assert.equal(await read('First-dev.a-1.0.apk'), 'original apk')
    assert.equal(await read('Second-dev.b.apk'), 'downloaded')
    assert.equal(await app.evaluate(() => globalThis.folders), 1)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = globalThis.oldOpen
      delete globalThis.oldOpen
      delete globalThis.folders
    })
  }
})

test('a reused wireless address cannot receive the rest of a confirmed batch', async () => {
  await write('wireless')
  const address = '192.168.0.3:5555'
  await page.getByLabel('选择设备').selectOption(address, { timeout: 8500 })
  await selectPair()
  await write('delay-action')
  try {
    await runAppAction('停止')
    await until(async () => (await readdir(dir)).includes('doing'))
    await write('next-device')
    // Even before the next scan, ADB must target the original transport, never the new phone.
    await rm(file('delay-action'))
    await dialog()
      .getByText(/已中止剩余 1 项操作/)
      .waitFor()
    assert.equal((await read('mutations')).trim(), 'am force-stop --user 0 dev.a')
    // Same serial, model and Android user. Only the transport ID changed.
    await page.getByText(/设备连接已变化，已重置/).waitFor({ timeout: 8500 })
    await dialog().waitFor({ state: 'hidden', timeout: 8500 })
    await text('First').waitFor()
    assert.equal(await selectedApps().count(), 0)
    assert.equal((await read('commands')).match(/query 0 user/g)?.length, 2)
    await page.getByRole('button', { name: '查看结果' }).click()
    assert.ok((await dialog().innerText()).includes(address))
    assert.match(await dialog().innerText(), /已完成\s+dev.a/)
    await page.keyboard.press('Escape')
  } finally {
    await rm(file('delay-action'), { force: true })
  }
})

test('interrupted installs report completed files and reload the current user', async () => {
  await tab('应用')
  await text('First').waitFor()
  await write('switch-install')
  await app.evaluate(({ dialog }, dir) => {
    globalThis.oldOpen = dialog.showOpenDialog
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [dir + '/first.apk', dir + '/second.apk']
    })
  }, dir)
  try {
    await button('安装 APK').click()
    await dialog()
      .getByText(/已中止剩余 1 项安装/)
      .waitFor()
    assert.match(await dialog().innerText(), /已完成\s+first.apk/)
    assert.match(await dialog().innerText(), /已安装 1 \/ 2/)
    await until(async () => (await read('commands')).includes('query 10 user'))
    assert.equal((await read('commands')).match(/^install /gm)?.length, 1)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = globalThis.oldOpen
      delete globalThis.oldOpen
    })
  }
})

test('download size mismatch preserves the original file and reports actual bytes', async () => {
  await saveToOutput()
  await write('output', 'original')
  await assert.rejects(run('review', 'pull', '/sdcard/changing.txt', '14336'), /下载大小/)
  const [record] = await run('review', 'transfers')
  assert.equal(record.status, '失败')
  assert.equal(record.done, 10)
  assert.equal(await read('output'), 'original')
})

test('Escape preserves the exact committed path including trailing spaces', async () => {
  await write('listing', '41ed|4096|99|./space \n')
  await tab('文件')
  await panel.getByTitle('图标视图').click()
  await panel.locator('.luna-icon-list-name-wrapper').first().dblclick()
  const input = panel.getByLabel('设备路径')
  await until(async () => (await input.inputValue()) === '/space ')
  await panel.locator('.luna-path-bar-address').click({ position: { x: 320, y: 10 } })
  await input.fill('/cancel-this')
  await page.keyboard.press('Escape')
  await input.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '/space ')
  assert.doesNotMatch(await read('commands'), /cd '\/space'|cancel-this/)
})

test('an offscreen child does not discard a valid layout', async () => {
  const xml = await captureFixture()
  await write('display', 'Display: mDisplayId=0\n cur=360x640\n mRotation=0\n')
  await write('hierarchy.xml', xml.replace('[0,0][100,38]', '[0,610][100,660]'))
  await tab('布局')
  await until(() => button('保存 XML').isEnabled())
  assert.equal((await read('commands')).match(/screencap/g)?.length, 1)
})

test('screenshot export errors remain visible alongside layout errors', async () => {
  await captureFixture()
  await write('legacy-layout')
  await write('layout-busy')
  await tab('布局')
  await panel.getByText(/截图已更新/).waitFor()
  await app.evaluate(({ dialog }) => {
    globalThis.oldSave = dialog.showSaveDialog
    dialog.showSaveDialog = async () => {
      throw Error('SAVE_DENIED')
    }
  })
  try {
    await button('保存截图').click()
    await panel.getByText(/SAVE_DENIED/).waitFor()
    await panel.getByText(/截图已更新/).waitFor()
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = globalThis.oldSave
      delete globalThis.oldSave
    })
  }
})

test('clear checkpoints logs received immediately before the render timer fires', async () => {
  await write('waitlog')
  const next = logPacket('preclear')
  next.writeUInt32LE(266123457, 16)
  await write('delayed-log', next)
  await tab('日志')
  await text('preserved').waitFor()
  await page.evaluate(() => {
    const off = window.desktop.adb.subscribe((data) => {
      if (data.entries?.some((e) => e.message === 'preclear')) {
        document.querySelector('.device-logs button[title="清屏"]').click()
        off()
      }
    })
  })
  await rm(file('waitlog'))
  await panel.getByText('0 / 0 条').waitFor()
  await button('暂停').click()
  const fresh = logPacket('afterclear')
  fresh.writeUInt32LE(266123458, 16)
  await write('initial-log', next)
  await write('new-log', fresh)
  await button('继续').click()
  await text('afterclear').waitFor()
  assert.equal(await text('preclear').count(), 0)
  assert.match(await panel.locator('.log-status').innerText(), /1 \/ 1 条/)
})

test('filtering after log rollover removes all stale rows from the viewport', async () => {
  await tab('日志')
  await text('preserved').waitFor()
  await button('暂停').click()
  const packets = Array.from({ length: 12000 }, (_, i) => {
    const p = logPacket('seq-' + i)
    p.writeUInt32LE(266123457 + i, 16)
    return p
  })
  await write('new-log', Buffer.concat(packets))
  await button('继续').click()
  await text('seq-11999').waitFor({ timeout: 10000 })
  await button('暂停').click()
  await panel.getByPlaceholder('过滤', { exact: true }).fill('seq-11999')
  await panel.getByText(/1 \/ 9\d+ 条/).waitFor()
  const filtered = panel.locator('.adb-log .luna-virtual-list-items .luna-logcat-message')
  await until(async () => (await filtered.count()) === 1)
  assert.deepEqual(await filtered.allTextContents(), ['seq-11999'])
})

for (const marker of ['reassign', 'swap-hardware']) {
  test('batch refuses a replaced device before the next scan: ' + marker, async () => {
    await selectPair()
    await write(marker)
    await runAppAction('停止')
    await dialog()
      .getByText(/已中止剩余 1 项操作/)
      .waitFor()
    assert.equal((await read('mutations')).trim(), 'am force-stop --user 0 dev.a')
    if (marker === 'swap-hardware') {
      await page.getByText(/设备连接已变化，已重置/).waitFor({ timeout: 8500 })
      await text('First').waitFor()
      assert.equal(await selectedApps().count(), 0)
    }
  })
}

test('install stops when an ADB server recycles its transport ID', async () => {
  await tab('应用')
  await text('First').waitFor()
  await write('reassign')
  await app.evaluate(({ dialog }, dir) => {
    globalThis.oldOpen = dialog.showOpenDialog
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [dir + '/first.apk', dir + '/second.apk']
    })
  }, dir)
  try {
    await button('安装 APK').click()
    await dialog()
      .getByText(/已中止剩余 1 项安装/)
      .waitFor()
    assert.equal((await read('commands')).match(/^install /gm)?.length, 1)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = globalThis.oldOpen
      delete globalThis.oldOpen
    })
  }
})

test('Root status follows the same device across a new transport', async () => {
  await text('Review Phone').waitFor()
  await write('reconnect-root')
  await overviewAction('Root 模式')
  await page.getByText(/已确认 ADB 处于 Root 模式/).waitFor()
  await text('Review Phone').waitFor()
  await button('更多操作').click()
  assert.ok(await moreItem('Root 模式已开启').isDisabled())
  assert.equal((await read('commands')).match(/^root$/gm)?.length, 1)
})

test('batch APK export rejects short files even when only stat supplies the size', async () => {
  await selectPair()
  await write('partial-apk', 'bad')
  const folder = file('short-apks')
  await mkdir(folder)
  await app.evaluate(({ dialog }, folder) => {
    globalThis.oldOpen = dialog.showOpenDialog
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, folder)
  try {
    await runAppAction('导出 APK')
    await dialog()
      .getByText(/导出 APK成功 0 \/ 2/)
      .waitFor()
    assert.deepEqual(await readdir(folder), [])
    assert.equal((await run('review', 'transfers')).filter((t) => t.status === '失败').length, 2)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = globalThis.oldOpen
      delete globalThis.oldOpen
    })
  }
})

test('APK export refuses empty or short downloads without replacing a local file', async () => {
  await saveToOutput()
  await write('output', 'original apk')
  await tab('应用')
  await selectFirst()
  for (const [i, data] of ['', 'short'].entries()) {
    await write('partial-apk', data)
    await runAppAction('导出 APK')
    await until(
      async () => (await run('review', 'transfers')).filter((t) => t.status === '失败').length === i + 1
    )
    assert.equal(await read('output'), 'original apk')
  }
  assert.doesNotMatch(await read('commands'), /stat -Lc %s .*base.apk/)
  await assert.rejects(run('review', 'exportApk', 'dev.b', '0'), /下载大小/)
  assert.match(await read('commands'), /stat -Lc %s .*base.apk/)
  assert.equal(await read('output'), 'original apk')
})

test('blur and Enter preserve unmodified and newly entered spaces in folder names', async () => {
  await tab('文件')
  await text('A.txt').waitFor()
  const input = panel.getByLabel('设备路径')
  const edit = () => panel.locator('.luna-path-bar-address').click({ position: { x: 320, y: 10 } })
  await edit()
  await input.fill('/space ')
  await input.press('Enter')
  await input.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '/space ')
  await edit()
  await panel.getByPlaceholder('过滤', { exact: true }).click()
  await input.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '/space ')
  await edit()
  await input.fill('/second  ')
  await panel.getByPlaceholder('过滤', { exact: true }).click()
  await input.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '/second  ')
  const commands = await read('commands')
  assert.match(commands, /cd '\/space '/)
  assert.match(commands, /cd '\/second  '/)
  assert.doesNotMatch(commands, /cd '\/space'|cd '\/second'/)
})

test('active log filter removes expired matches during automatic rollover', async () => {
  const packets = Array.from({ length: 9999 }, (_, i) => {
    const packet = logPacket((i < 800 || i === 9998 ? 'needle-' : 'normal-') + i)
    packet.writeUInt32LE(266123456 + i, 16)
    return packet
  })
  await write('initial-log', Buffer.concat(packets))
  await write('waitlog')
  const fresh = logPacket('different')
  fresh.writeUInt32LE(266133456, 16)
  await write('delayed-log', fresh)
  await tab('日志')
  await panel.getByPlaceholder('过滤', { exact: true }).fill('needle-')
  await panel.getByText('801 / 9999 条').waitFor({ timeout: 12000 })
  await text('needle-9998').waitFor()
  await rm(file('waitlog'))
  await panel.getByText('1 / 9091 条').waitFor()
  const rows = panel.locator('.adb-log .luna-virtual-list-items .luna-logcat-message')
  await until(async () => (await rows.count()) === 1)
  assert.deepEqual(await rows.allTextContents(), ['needle-9998'])
})

for (const [action, marker] of [
  ['delete', 'reused'],
  ['clearLogs', 'reused'],
  ['delete', 'new-hardware'],
  ['clearLogs', 'late-swap']
]) {
  test(action + ' cancels when target changes at confirmation: ' + marker, async () => {
    await duringConfirmation(marker, () =>
      assert.rejects(run('review', action, '/sdcard/test.txt'), /设备连接|设备身份/)
    )
    assert.equal(await read('mutations'), '')
    if (marker === 'reused') assert.doesNotMatch(await read('commands'), /rm (?:-r )?'\/sdcard|logcat -c/)
  })
}
test('confirmed file deletion and log clearing run once on an unchanged phone', async () => {
  await run('review', 'delete', '/sdcard/test.txt')
  await run('review', 'clearLogs')
  assert.equal((await read('mutations')).trim(), 'rm /sdcard/test.txt\nlogcat -c')
})

test('APK export checks the device again after the save picker', async () => {
  await run('review', 'apps', 'user')
  await app.evaluate(
    ({ dialog }, [path, filePath]) => {
      dialog.showSaveDialog = async () => {
        process.getBuiltinModule('node:fs').writeFileSync(path, '')
        return { canceled: false, filePath }
      }
    },
    [file('reused'), file('output')]
  )
  try {
    await assert.rejects(run('review', 'exportApk', 'dev.a', '0'), /设备连接/)
    assert.doesNotMatch(await read('commands'), /^pull /m)
  } finally {
    await saveToOutput()
  }
})

test('pause keeps the first process snapshot scoped to the original log stream', async () => {
  await write('ps', '123 10001 u0_a1 10 00:00:00 dev.a\n')
  const logs = panel.locator('.adb-log .luna-virtual-list-items .luna-logcat-message')
  await hold(() => tab('日志'))
  try {
    await logs.first().waitFor()
    await panel.getByTitle('暂停', { exact: true }).click()
    await panel.getByTitle('继续', { exact: true }).waitFor()
  } finally {
    await release()
  }
  const pkg = panel.getByPlaceholder('包名', { exact: true })
  await pkg.fill('dev.a')
  await text('preserved').waitFor()
  await write('ps', '123 10002 u0_a2 10 00:00:00 dev.b\n')
  await write('new-log', logPacket('fresh'))
  await panel.getByTitle('继续', { exact: true }).click()
  await pkg.fill('dev.b')
  await text('fresh').waitFor()
  assert.deepEqual(await logs.allTextContents(), ['fresh'])
  await pkg.fill('dev.a')
  await text('preserved').waitFor()
  assert.deepEqual(await logs.allTextContents(), ['preserved'])
})

test('a batch finishing after reconnect still reports the original session and interrupted items', async () => {
  await selectPair()
  await write('delay-action')
  try {
    await runAppAction('停止')
    await until(async () => (await readdir(dir)).includes('doing'))
    await write('reconnect-root')
    await write('rooted')
    await page.getByText(/设备连接已变化，已重置/).waitFor({ timeout: 8500 })
    await text('First').waitFor()
    await rm(file('delay-action'))
    await page.getByRole('button', { name: '查看结果' }).click()
    const report = dialog()
    await report.getByText(/已中止剩余 1 项操作/).waitFor()
    assert.match(await report.innerText(), /设备 review.*用户 0/)
    assert.match(await report.innerText(), /已完成\s+dev.a/)
    assert.equal((await read('mutations')).trim(), 'am force-stop --user 0 dev.a')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '查看结果' }).waitFor({ state: 'hidden' })
    assert.equal(await selectedApps().count(), 0)
  } finally {
    await rm(file('delay-action'), { force: true })
  }
})

for (const action of ['pull', 'pullFolder']) {
  test(action + ' cancels after the save picker switches devices', async () => {
    await run('review', 'files', '/')
    await write('output', 'previous copy')
    await app.evaluate(({ dialog }, dest) => {
      globalThis.savedPickers = [dialog.showSaveDialog, dialog.showOpenDialog]
      dialog.showSaveDialog = dialog.showOpenDialog = async () => {
        process.getBuiltinModule('node:fs').writeFileSync(dest + '/reused', '')
        return { canceled: false, filePaths: [dest], filePath: dest + '/output' }
      }
    }, dir)
    try {
      await assert.rejects(run('review', action, action === 'pull' ? '/A.txt' : '/copied', '10'), /设备连接/)
      assert.equal(await read('output'), 'previous copy')
      assert.ok(!(await readdir(dir)).includes('copied'))
      assert.doesNotMatch(await read('commands'), /^pull /m)
    } finally {
      await app.evaluate(({ dialog }) => {
        ;[dialog.showSaveDialog, dialog.showOpenDialog] = globalThis.savedPickers
        delete globalThis.savedPickers
      })
    }
  })
}
test('download never publishes a same-size file if hardware changes during pull', async () => {
  await write('output', 'keep me')
  await write('swap-on-pull')
  await saveToOutput()
  await assert.rejects(run('review', 'pull', '/A.txt', '10'), /设备身份/)
  assert.equal(await read('output'), 'keep me')
  assert.ok(!(await readdir(dir)).some((name) => name.startsWith('.hitools-')))
})
test('folder download stops before the second file if the first pull changes device', async () => {
  await write('swap-on-pull')
  await app.evaluate(({ dialog }, dest) => {
    globalThis.savedPicker = dialog.showOpenDialog
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dest] })
  }, dir)
  try {
    await assert.rejects(run('review', 'pullFolder', '/interrupted-folder'), /设备身份/)
    assert.equal((await read('commands')).match(/^pull /gm)?.length, 1)
    await assert.rejects(readdir(file('interrupted-folder')), { code: 'ENOENT' })
    assert.ok(!(await readdir(dir)).some((name) => name.startsWith('.hitools-')))
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = globalThis.savedPicker
      delete globalThis.savedPicker
    })
  }
})
test('a directory replacing the selected file at confirmation cannot be deleted recursively', async () => {
  await write('listing', '81b4|10|20|1:17:20:20|./A.txt\n')
  await tab('文件')
  await text('A.txt').click({ button: 'right' })
  await duringConfirmation('replaced', async () => {
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    await panel.getByText(/文件已变化/).waitFor()
    assert.ok((await readdir(dir)).includes('replaced'))
    assert.equal(await read('mutations'), '')
    assert.doesNotMatch(await read('commands'), /rm -r /)
  })
})
test('a stale file listing is rejected before the confirmation', async () => {
  await write('listing', '81b4|10|20|1:99:20:20|./A.txt\n')
  await tab('文件')
  await text('A.txt').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await panel.getByText(/文件已变化/).waitFor()
  assert.equal(await read('mutations'), '')
})
for (const marker of ['new-inode', 'modified']) {
  test('delete rejects a change at confirmation: ' + marker, async () => {
    await duringConfirmation(marker, () => assert.rejects(run('review', 'delete', '/A.txt'), /文件已变化/))
    assert.equal(await read('mutations'), '')
  })
}
test('only a verified directory uses recursive deletion, never its symlink', async () => {
  await write('replaced')
  await run('review', 'delete', '/folder')
  await write('link-entry')
  await run('review', 'delete', '/link')
  assert.equal((await read('mutations')).trim(), 'rm -r /folder\nrm /link')
})
test('rename preserves concurrent destinations and allows a fresh name', async () => {
  await write('device/from.txt', 'source')
  const version = '81b4|6|20|1:17:20:20'
  const move = (name) => run('review', 'rename', remote + '/from.txt', name, version)
  await assert.rejects(run('review', 'rename', remote + '/from.txt', 'renamed.txt'), /无法确认文件身份/)
  await assert.rejects(
    run('review', 'rename', remote + '/from.txt', 'renamed.txt', '81b4|6|20|1:99:20:20'),
    /文件已变化/
  )
  await write('rename-race')
  await assert.rejects(move('renamed.txt'), /文件已存在/)
  await rm(file('rename-race'))
  assert.equal(await read('device/from.txt'), 'source')
  assert.equal(await read('device/renamed.txt'), 'concurrent')
  await assert.rejects(move('renamed.txt'), /文件已存在/)
  await move("valid 'name'.txt")
  assert.equal(await read("device/valid 'name'.txt"), 'source')
  assert.ok(!(await readdir(remote)).includes('from.txt'))
})
for (const [marker, expected] of [
  ['reused', /设备连接/],
  ['new-hardware', /设备身份/],
  ['changed-ip', /IP 地址已变化/]
]) {
  test('wireless mode revalidates the phone and address at confirmation: ' + marker, async () => {
    await captureFixture()
    const mgr = await openManager()
    try {
      await duringConfirmation(marker, () =>
        assert.rejects(
          mgr.evaluate(() => window.desktop.adb.run('review', 'wirelessMode')),
          expected
        )
      )
      assert.doesNotMatch(await read('commands'), /^tcpip |^connect /m)
    } finally {
      await mgr.close()
    }
  })
}
for (const existing of [false, true]) {
  test(
    'wireless mode rejects an unexpected phone and respects pre-existing connections: ' + existing,
    async () => {
      await captureFixture()
      if (existing) await write('wireless')
      await write('wrong-wireless')
      const mgr = await openManager()
      try {
        await assert.rejects(
          mgr.evaluate(() => window.desktop.adb.run('review', 'wirelessMode')),
          /无线设备身份/
        )
        assert.equal((await readdir(dir)).includes('wireless'), existing)
      } finally {
        await mgr.close()
      }
    }
  )
}

test('rename leaves a replacement directory and its children untouched', async () => {
  await write('device/stale.txt', 'source')
  await tab('文件')
  await text('A.txt').waitFor()
  await write('listing', '81b4|6|20|1:17:20:20|./stale.txt\n')
  await panel.locator('.luna-path-bar-address').click()
  const address = panel.getByLabel('设备路径')
  await address.fill(remote)
  await address.press('Enter')
  await text('stale.txt').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '重命名' }).click()
  await dialog().locator('input').fill('moved.txt')
  await rename(file('device/stale.txt'), file('device/original.txt'))
  await mkdir(file('device/stale.txt'))
  await write('device/stale.txt/child.txt', 'keep')
  await write('listing', '41ed|4096|70|1:18:70:70|./stale.txt\n')
  await dialog().getByRole('button', { name: '确定' }).click()
  await panel.getByText(/文件已变化/).waitFor()
  assert.equal(await read('device/stale.txt/child.txt'), 'keep')
  assert.equal(await read('device/original.txt'), 'source')
  assert.ok(!(await readdir(remote)).includes('moved.txt'))
})
for (const marker of ['wifi-delay', 'read-error', 'swap-wireless']) {
  test('wireless mode cleans up only the new transport on verification failure: ' + marker, async () => {
    await captureFixture()
    await write('wrong-wireless')
    await write(marker)
    const mgr = await openManager()
    try {
      await assert.rejects(
        mgr.evaluate(() => window.desktop.adb.run('review', 'wirelessMode')),
        marker === 'read-error' ? /hardware lookup failed/ : /无线设备身份/
      )
      const commands = await read('commands')
      if (marker === 'wifi-delay') assert.match(commands, /^retry 192\.168\.0\.3:5555$/m)
      const list = (await run('', 'devices')).devices
      const remaining = list.find((d) => d.serial === '192.168.0.3:5555')
      if (marker === 'swap-wireless') {
        assert.equal(remaining?.transportId, '42')
        assert.doesNotMatch(commands, /^disconnect /m)
      } else {
        assert.equal(remaining, undefined)
        assert.match(commands, /^disconnect 192\.168\.0\.3:5555$/m)
      }
    } finally {
      await mgr.close()
    }
  })
}
test('process memory sorting uses bytes for mixed units in both directions', async () => {
  await write(
    'top',
    'PID %CPU TIME+ RES UID USER NAME [ARGS]\n' +
      '1 1.2 1:00.01 8192k 10001 u0_a1 dev.a dev.a\n' +
      '2 4.2 0:40.22 512MB 10002 u0_a2 dev.b dev.b\n' +
      '3 5.2 0:50.01 24M 1000 system system_server system_server\n'
  )
  await tab('进程')
  await text('First').waitFor()
  const cells = panel.locator('tr.luna-data-grid-node td:nth-child(4)')
  assert.deepEqual(await cells.allInnerTexts(), ['512MB', '24M', '8192k'])
  await panel.locator('th[data-id=res]').click()
  await until(async () => (await cells.first().innerText()) === '8192k')
  assert.deepEqual(await cells.allInnerTexts(), ['8192k', '24M', '512MB'])
})
async function freezePair() {
  await write(
    'packages',
    'APP {"id":"dev.a","label":"Ice","enabled":false}\nAPP {"id":"dev.b","label":"Off","enabled":false}\n'
  )
  await write('freeze-list', '["dev.a"]')
}
const tile = (id) => panel.locator('[data-package="' + id + '"]')
test('ColorOS mixed enable excludes frozen apps and reads back the live result', async () => {
  await freezePair()
  await tab('应用')
  await text('Ice').click()
  await checkAppAction('启用', 'absent')
  await checkAppAction('解冻并启动', 'enabled')
  await assert.rejects(run('review', 'enable', 'dev.a', '0'), /速冻/)
  await text('Off').click({ modifiers: ['Shift'] })
  await runAppAction('启用')
  await panel
    .getByRole('status')
    .getByText(/启用成功 1 \/ 1 个应用，跳过 1 个/)
    .waitFor()
  assert.equal((await read('mutations')).trim(), 'pm enable --user 0 dev.b')
  assert.equal(await tile('dev.a').getAttribute('data-state'), '已速冻')
  assert.equal(await tile('dev.b').getAttribute('data-state'), '已启用')
  assert.doesNotMatch(await read('commands'), /dumpsys package/)
})
test('ColorOS rejects stale enable and never treats an unavailable snapshot as disabled', async () => {
  await freezePair()
  await tab('应用')
  await text('Off').click()
  await write('freeze-list', '["dev.a","dev.b"]')
  await runAppAction('启用')
  await until(async () => (await tile('dev.b').getAttribute('data-state')) === '已速冻')
  await rm(file('freeze-list'))
  await write('frozen', 'Permission denied\n')
  await runAppAction('应用信息')
  await dialog().getByText('速冻状态未知', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await checkAppAction('启用', 'absent')
  await assert.rejects(run('review', 'enable', 'dev.b', '0'), /速冻/)
  assert.equal(await read('mutations'), '')
  await write('freeze-list', '[]')
  await button('刷新').click()
  await until(async () => (await tile('dev.b').getAttribute('data-state')) === '已禁用')
})
test('ColorOS thaw is confirmed, starts the selected app and verifies the result without pm enable', async () => {
  await freezePair()
  await tab('应用')
  await text('Ice').click()
  await app.evaluate(({ dialog }) => {
    globalThis.thawConfirm = 0
    dialog.showMessageBox = async (_, o) => ({
      response: o.message.includes('解冻') && ++globalThis.thawConfirm === 2 ? 0 : 1
    })
  })
  try {
    await runAppAction('解冻并启动')
    await until(async () => await app.evaluate(() => globalThis.thawConfirm === 1))
    assert.equal(await read('mutations'), '')
    await runAppAction('解冻并启动')
    await until(async () => (await tile('dev.a').getAttribute('data-state')) === '已启用')
    assert.match((await read('mutations')).trim(), /^am start .*dev\.a\/\.Main/)
    assert.doesNotMatch(await read('mutations'), /pm enable/)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 0 })
    })
  }
})
test('ColorOS ignores a successful command when the device still reports disabled', async () => {
  await freezePair()
  await write('ignore-change')
  await tab('应用')
  await text('Ice').click()
  await text('Off').click({ modifiers: ['Shift'] })
  await runAppAction('启用')
  await dialog()
    .getByText(/dev.b.*未生效/)
    .waitFor()
  assert.equal(await tile('dev.b').getAttribute('data-state'), '已禁用')
})
test('ColorOS new running process refreshes its cached frozen metadata', async () => {
  await freezePair()
  const top = 'PID %CPU TIME+ RES UID USER NAME [ARGS]\n2 4.2 0:40.22 512MB 10002 u0_a2 dev.b dev.b\n'
  await write('top', top)
  await tab('进程')
  await text('Off').waitFor()
  await write('dev.a.state', 'true\n')
  await write('freeze-list', '[]')
  await write('top', top + '1 1.2 1:00.01 8192k 10001 u0_a1 dev.a dev.a\n')
  await text('Ice').waitFor({ timeout: 10000 })
  await panel.locator('tr').filter({ hasText: 'Ice' }).locator('.package-icon[data-state="已启用"]').waitFor()
  assert.equal((await read('commands')).match(/^query 0 all$/gm)?.length, 1)
})
test('ColorOS frozen apps keep color and a snowflake while regular disabled icons stay gray', async () => {
  await write(
    'packages',
    'APP {"id":"dev.a","label":"Ice","enabled":false}\nAPP {"id":"dev.b","label":"Off","enabled":false}\n'
  )
  await write(
    'frozen',
    '  Package [dev.a] (123):\n    User 0: installed=true enabled=2 ofs=2\n  Package [dev.b] (456):\n    User 0: installed=true enabled=2 ofs=0\n'
  )
  await tab('应用')
  await text('Ice').waitFor()
  const style = (id) =>
    panel.locator('[data-package="' + id + '"] img').evaluate((image) => ({
      filter: getComputedStyle(image).filter,
      badge: getComputedStyle(image.parentElement, '::after').backgroundImage !== 'none'
    }))
  assert.deepEqual(await style('dev.a'), { filter: 'none', badge: true })
  assert.deepEqual(await style('dev.b'), { filter: 'grayscale(1)', badge: false })
  assert.deepEqual(await style('dev.last'), { filter: 'none', badge: false })
  await text('Ice').click()
  await runAppAction('应用信息')
  await dialog().getByText('已速冻', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await panel.getByTitle('列表视图').click()
  await text('已速冻').waitFor()
  await text('已禁用').waitFor()
  await text('已启用').waitFor()
})

test('live package details refresh metadata and selected application actions together', async () => {
  await tab('应用')
  await text('First').click()
  const updated = {
    id: 'dev.a',
    label: 'Current',
    version: '2.0',
    enabled: false,
    system: false,
    appSize: 8388608,
    apkSize: 4194304,
    signature: 'updated-signature'
  }
  await write('packages', 'APP ' + JSON.stringify(updated) + '\n')
  await runAppAction('应用信息')
  await dialog().getByText('8M', { exact: true }).waitFor()
  for (const value of ['Current', '2.0', '已禁用', '4M', 'updated-signature']) {
    assert.ok(await dialog().getByText(value, { exact: true }).isVisible())
  }
  await page.keyboard.press('Escape')
  await text('Current').waitFor()
  await checkAppAction('启动', 'disabled')
  await checkAppAction('启用', 'enabled')
  assert.equal(await text('First').count(), 0)
  assert.equal((await read('commands')).match(/^query 0 dev\.a$/gm)?.length, 1)
})

test('closing the manager while verifying a new wireless target still disconnects the wrong phone', async () => {
  await captureFixture()
  await write('wrong-wireless')
  await write('wireless-hold')
  const mgr = await openManager()
  try {
    await mgr.getByText('review', { exact: true }).click()
    await hold(() => mgr.getByTitle('无线模式').click())
    await mgr.close()
    await release()
    await until(async () => (await read('commands')).includes('disconnect 192.168.0.3:5555'))
    assert.ok(!(await readdir(dir)).includes('wireless'))
  } finally {
    await rm(file('hold'), { force: true })
    if (!mgr.isClosed()) await mgr.close()
  }
})

for (const phase of ['listing', 'picker', 'pull']) {
  test('same-size download source replacement preserves the local file: ' + phase, async () => {
    await write('listing', '81b4|10|20|1:17:20:20|./selected.txt\n')
    await write('output', 'keep this copy')
    await tab('文件')
    await text('selected.txt').click({ button: 'right' })
    if (phase === 'listing') await write('new-inode')
    if (phase === 'pull') await write('change-on-pull')
    await app.evaluate(
      ({ dialog }, [dir, phase]) => {
        globalThis.beforePicker = dialog.showSaveDialog
        dialog.showSaveDialog = async () => {
          if (phase === 'picker') process.getBuiltinModule('node:fs').writeFileSync(dir + '/new-inode', '')
          return { canceled: false, filePath: dir + '/output' }
        }
      },
      [dir, phase]
    )
    try {
      await page.getByRole('menuitem', { name: '下载', exact: true }).click()
      await panel.getByText(/设备文件已变化/).waitFor()
      assert.equal(await read('output'), 'keep this copy')
      assert.equal(/^pull /m.test(await read('commands')), phase === 'pull')
      assert.ok(!(await readdir(dir)).some((name) => name.startsWith('.hitools-')))
    } finally {
      await app.evaluate(({ dialog }) => {
        dialog.showSaveDialog = globalThis.beforePicker
        delete globalThis.beforePicker
      })
    }
  })
}

for (const when of ['before opening', 'while open']) {
  test('Android user switch closes stale application details and clears selection: ' + when, async () => {
    await tab('应用')
    await text('First').click()
    if (when === 'while open') {
      await runAppAction('应用信息')
      await dialog().getByText('1.0', { exact: true }).waitFor()
      await until(async () => (await read('commands')).includes('query 0 dev.a'))
      await delay(250)
    }
    await write('packages', 'APP {"id":"dev.other","label":"ProfileTen","enabled":true,"system":false}\n')
    await write('user', '10')
    if (when === 'before opening') await runAppAction('应用信息')
    await text('ProfileTen').waitFor({ timeout: 8500 })
    assert.equal(await dialog().count(), 0)
    assert.equal(await text('First').count(), 0)
    assert.match(await panel.getByRole('status').innerText(), /用户 10/)
    assert.equal(await selectedApps().count(), 0)
    assert.equal(await read('mutations'), '')
  })
}

test('a package service outage preserves the current user metadata and recovers on next read', async () => {
  await tab('应用')
  await text('First').click()
  await write('service-error')
  await runAppAction('应用信息')
  await dialog()
    .getByText(/应用服务暂时不可用/)
    .waitFor()
  for (const value of ['First', '1.0', '1M', '512', '256'])
    assert.ok(await dialog().getByText(value, { exact: true }).isVisible())
  await page.keyboard.press('Escape')
  await text('First').waitFor()
  await rm(file('service-error'))
  await write(
    'packages',
    'APP {"id":"dev.a","label":"Recovered","version":"2.0","enabled":false,"system":false}\n'
  )
  await runAppAction('应用信息')
  await dialog().getByText('Recovered').waitFor()
  assert.equal(
    await dialog()
      .getByText(/应用服务暂时不可用/)
      .count(),
    0
  )
  await page.keyboard.press('Escape')
  await text('Recovered').waitFor()
  await checkAppAction('启用', 'enabled')
})

for (const batch of [false, true]) {
  test('APK export reads the installed revision without opening details, batch=' + batch, async () => {
    if (batch) await selectPair()
    else {
      await tab('应用')
      await text('First').click()
    }
    const rows = [
      { id: 'dev.a', label: 'Current', version: '2.0' },
      { id: 'dev.b', label: 'Other', version: '3.0' }
    ]
    const contents = batch ? 'new-package-longer' : 'version2.0'
    await write(
      'packages',
      rows
        .map(
          (row) => 'APP ' + JSON.stringify({ ...row, enabled: true, system: false, apkSize: contents.length })
        )
        .join('\n') + '\n'
    )
    await write('partial-apk', contents)
    const folder = file('new-apk-' + batch)
    await mkdir(folder)
    await app.evaluate(({ dialog }, folder) => {
      globalThis.exportPickers = [dialog.showSaveDialog, dialog.showOpenDialog]
      dialog.showSaveDialog = async (_, opts) => ({
        canceled: false,
        filePath: folder + '/' + opts.defaultPath
      })
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, folder)
    try {
      await runAppAction('导出 APK')
      await until(async () => (await readdir(folder)).includes('Current-dev.a-2.0.apk'))
      assert.equal(await readFile(join(folder, 'Current-dev.a-2.0.apk'), 'utf8'), contents)
      if (batch) {
        await until(async () => (await readdir(folder)).includes('Other-dev.b-3.0.apk'))
        assert.equal(await readFile(join(folder, 'Other-dev.b-3.0.apk'), 'utf8'), contents)
      }
      await until(() => button('刷新').isEnabled())
      await text('Current').waitFor()
      if (batch) await text('Other').waitFor()
    } finally {
      await app.evaluate(({ dialog }) => {
        ;[dialog.showSaveDialog, dialog.showOpenDialog] = globalThis.exportPickers
        delete globalThis.exportPickers
      })
    }
  })
}

test('APK replacement during a save picker cancels export before pull', async () => {
  await write('output', 'preserve local APK')
  await app.evaluate(({ dialog }, dir) => {
    globalThis.beforePicker = dialog.showSaveDialog
    dialog.showSaveDialog = async () => {
      process.getBuiltinModule('node:fs').writeFileSync(dir + '/updated-path', '')
      return { canceled: false, filePath: dir + '/output' }
    }
  }, dir)
  try {
    await assert.rejects(run('review', 'exportApk', 'dev.a', '0'), /应用已更新/)
    assert.equal(await read('output'), 'preserve local APK')
    assert.doesNotMatch(await read('commands'), /^pull /m)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = globalThis.beforePicker
      delete globalThis.beforePicker
    })
  }
})

test('APK replacement during pull cannot publish under the old name', async () => {
  await write('output', 'original APK')
  await write('apk-update-on-pull')
  await saveToOutput()
  await assert.rejects(run('review', 'exportApk', 'dev.a', '0'), /应用已更新/)
  assert.match(await read('commands'), /^pull /m)
  assert.equal(await read('output'), 'original APK')
  assert.ok(!(await readdir(dir)).some((name) => name.startsWith('.hitools-')))
})

for (const replaced of [true, false]) {
  test('downloading a symlink checks the target listed before the picker, replaced=' + replaced, async () => {
    await saveToOutput()
    await write('link-entry')
    await write('listing', 'a1ff|10|20|1:17:20:20|./link.txt\ntarget|81b4|10|20|1:34:20:20|./link.txt\n')
    await write('output', 'keep-local')
    await tab('文件')
    await text('link.txt').click({ button: 'right' })
    if (replaced) {
      await write('target-changed')
      await write('partial-apk', 'swapped-in')
    }
    await page.getByRole('menuitem', { name: '下载', exact: true }).click()
    await panel.getByText(replaced ? /设备文件已变化/ : /已保存 output/).waitFor()
    assert.equal(await read('output'), replaced ? 'keep-local' : 'downloaded')
    assert.equal(/^pull /m.test(await read('commands')), !replaced)
  })
}

test('media ranges reject a same-size replacement and release the old URL', async () => {
  await write('sample.webm', 'AAAABBBB')
  const url = await run('review', 'media', '/sample.webm')
  const part = (start) =>
    app.evaluate(
      async ({ net }, [url, start]) => {
        const response = await net.fetch(url, { headers: { Range: 'bytes=' + start + '-' + (start + 3) } })
        return [response.status, await response.text()]
      },
      [url, start]
    )
  try {
    assert.deepEqual(await part(0), [206, 'AAAA'])
    assert.deepEqual(await part(4), [206, 'BBBB'])
    await write('next-media', 'CCCCDDDD')
    await rename(file('next-media'), file('sample.webm'))
    assert.deepEqual(await part(4), [410, ''])
    assert.deepEqual(await part(0), [404, ''])
  } finally {
    await run('review', 'closeMedia', url)
  }
})

test('export updates selected app actions before the next batch without a full scan', async () => {
  await tab('应用')
  await text('First').click()
  await write(
    'packages',
    'APP {"id":"dev.a","label":"Changed","version":"2.0","enabled":false,"system":false,"apkSize":10}\nAPP {"id":"dev.b","label":"Second","enabled":true,"system":false}\n'
  )
  await saveToOutput()
  await runAppAction('导出 APK')
  await text('Changed').waitFor()
  await checkAppAction('启用', 'enabled')
  assert.equal(await read('output'), 'downloaded')
  await checkAppAction('启动', 'disabled')
  await text('Second').click({ modifiers: ['ControlOrMeta'] })
  await runAppAction('禁用')
  await panel.getByText(/禁用成功 1 \/ 1 个应用，跳过 1 个/).waitFor()
  assert.equal((await read('mutations')).trim(), 'pm disable-user --user 0 dev.b')
  await checkAppAction('禁用', 'absent')
  assert.equal((await read('commands')).match(/^query 0 (user|all)$/gm)?.length, 1)
})

test('batch clear invalidates old usage even if the next detail read falls back', async () => {
  await selectPair()
  await runAppAction('清除数据')
  await panel.getByText(/清除数据成功 2/).waitFor()
  await text('Second').click()
  await write('service-error')
  await runAppAction('应用信息')
  await dialog()
    .getByText(/应用服务暂时不可用/)
    .waitFor()
  assert.ok(await dialog().getByText('1M', { exact: true }).isVisible())
  for (const label of ['数据大小', '缓存大小']) {
    const row = dialog().locator('.package-details > div').filter({ hasText: label })
    assert.ok(await row.getByText('—', { exact: true }).isVisible())
  }
})

async function switchToTen() {
  await write('packages', 'APP {"id":"dev.other","label":"ProfileTen","enabled":true,"system":false}\n')
  await write('user', '10')
  await text('ProfileTen').waitFor({ timeout: 8500 })
  await until(async () => await button('安装 APK').isEnabled())
  assert.match(await panel.getByRole('status').innerText(), /用户 10/)
}
test('visible applications retry transient owner errors without manual refresh', async () => {
  await tab('应用')
  await text('First').click()
  await until(() => button('刷新').isEnabled())
  await write('user', '')
  await panel
    .getByRole('status')
    .getByText(/无法确定当前/)
    .waitFor({ timeout: 8000 })
  assert.equal(await text('First').count(), 0)
  await switchToTen()
  assert.equal(await selectedApps().count(), 0)
  assert.equal((await read('commands')).match(/^query 10 user$/gm)?.length, 1)
})
test('profile change resets old action feedback in the application footer', async () => {
  await tab('应用')
  await text('First').click()
  await runAppAction('启动')
  await panel.getByText(/已启动 dev.a/).waitFor()
  await switchToTen()
  assert.doesNotMatch(await panel.getByRole('status').innerText(), /dev\.a/)
})

test('a late app lookup after reload cannot bind the new process list to a stale service', async () => {
  await write('slow-owner')
  try {
    await hold(() =>
      page.evaluate(() => {
        void window.desktop.adb.run('review', 'app', 'dev.a', '0').catch(() => {})
      })
    )
    await page.reload()
    await nav('设备管理')
    await page.getByLabel('选择设备').selectOption('review')
    await release()
    await write(
      'top',
      'PID %CPU TIME+ RES UID USER NAME [ARGS]\n1 12.5 1:01.02 1024K 10001 u0_a1 dev.a:push dev.a:push\n'
    )
    await tab('进程')
    await text('First:push').waitFor()
    assert.equal((await read('commands')).match(/^query 0 all$/gm)?.length, 1)
  } finally {
    await rm(file('hold'), { force: true })
  }
})

for (const args of [['key', '4'], ['font', '1.2'], ['mapPort', 'forward', '8010 8088'], ['screenshot']]) {
  test('reassigned transport blocks ' + args[0] + ' before the next scan', async () => {
    await text('Review Phone').waitFor()
    await write('recipient')
    await write('reused')
    await assert.rejects(run('review', ...args), /设备连接/)
    assert.equal(await read('recipient'), '')
  })
}
for (const name of ['日志', '终端']) {
  test('reassigned transport blocks stream ' + name, async () => {
    await text('Review Phone').waitFor()
    await write('recipient')
    await write('reused')
    await tab(name)
    await until(
      async () =>
        await run('review', 'appUser').then(
          () => false,
          (err) => /设备未连接/.test(err.message)
        )
    )
    assert.doesNotMatch(await read('recipient'), /logcat -B|shell -e/)
  })
}
test('text preview rejects a replacement between listing and selection', async () => {
  await write('listing', '81b4|10|20|1:17:20:20|./note.txt\n')
  await tab('文件')
  await text('note.txt').waitFor()
  await write('new-inode')
  await text('note.txt').click()
  const preview = panel.locator('.device-preview')
  await preview.getByText(/设备文件已变化/).waitFor()
  assert.doesNotMatch(await preview.innerText(), /new-secret/)
  assert.doesNotMatch(await read('commands'), /head -c .*note\.txt/)
})
test('retry after failed folder download', async () => {
  await write('listing', '81b4|10|20|1:17:20:20|./one.txt\n')
  await write('partial-apk', 'abc')
  await app.evaluate(({ dialog }, dir) => {
    globalThis.open9 = dialog.showOpenDialog
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
  }, dir)
  try {
    const download = () => run('review', 'pullFolder', '/sdcard/Docs').catch((e) => e.message)
    const first = await download()
    assert.match(first, /下载大小/)
    await assert.rejects(readdir(file('Docs')), { code: 'ENOENT' })
    assert.ok(!(await readdir(dir)).some((name) => name.startsWith('.hitools-')))
    await rm(file('partial-apk'))
    const second = await download()
    assert.equal(await read('Docs/one.txt'), 'downloaded')
    assert.match(second, /已下载文件夹/)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = globalThis.open9
    })
  }
})
test('process labels after app inventory changed and manual app refresh', async () => {
  await write(
    'top',
    'PID %CPU TIME+ RES UID USER NAME [ARGS]\n1 12.5 1:01.02 1024K 10001 u0_a1 dev.a:push dev.a:push\n'
  )
  await tab('进程')
  await text('First:push').waitFor()
  await tab('应用')
  await text('First').waitFor()
  await write('packages', 'APP {"id":"dev.a","label":"V2","enabled":true,"system":false,"version":"2.0"}\n')
  await button('刷新').click()
  await text('V2').waitFor()
  await write(
    'top',
    'PID %CPU TIME+ RES UID USER NAME [ARGS]\n4 22.5 1:01.02 1024K 10001 u0_a1 dev.a:push dev.a:push\n'
  )
  await tab('进程')
  await text('22.5').waitFor()
  await text('V2:push').waitFor()
})
test('fresh disk usage after batch clear and stale diskstats snapshot on manual refresh', async () => {
  await write('stale-size')
  try {
    await selectPair()
    await runAppAction('清除数据')
    await panel.getByText(/清除数据成功 2/).waitFor()
    await panel.getByTitle('列表视图').click()
    const row = panel.locator('tr.luna-data-grid-node').filter({ hasText: 'dev.a' })
    await row.waitFor()

    await write('packages', 'APP {"id":"dev.a","label":"First","enabled":true,"system":false}\n')
    await button('刷新').click()
    await text('Last').waitFor()
    const stale = await row.innerText()
    assert.match(await read('known-keys'), /^usage dev\.a$/m)
    await write(
      'packages',
      'APP {"id":"dev.a","label":"First","enabled":true,"system":false,"appSize":1048576,"dataSize":0,"cacheSize":0}\n'
    )
    await text('dev.a').click()
    await runAppAction('应用信息')
    await until(async () => (await dialog().getByText('0', { exact: true }).count()) === 2)
    await page.keyboard.press('Escape')
    const live = await row.innerText()

    assert.equal(stale, live)
  } finally {
    await rm(file('stale-size'), { force: true })
  }
})
test('switch profile with same foreground package while sampling', async () => {
  await tab('性能')
  await text('FPS First').waitFor()
  await write('user', '10')
  await write('packages', 'APP {"id":"dev.a","label":"OtherProfile","enabled":true,"system":false}\n')
  await text('FPS OtherProfile').waitFor()
})

// adb-manifest.b64 is the binary XML produced by aapt2 link for
// <manifest package="dev.a"><application/></manifest>. No Android SDK needed here.
async function installedFixture(split = true, dual = false) {
  const { ZipFile } = await import('yazl')
  const { buffer } = await import('node:stream/consumers')
  const manifest = Buffer.from(
    await readFile(new URL('./fixtures/adb-manifest.b64', import.meta.url), 'utf8'),
    'base64'
  )
  for (const name of dual ? ['base', 'split', 'other'] : ['base', 'split']) {
    const zip = new ZipFile()
    const xml = Buffer.from(manifest)
    if (name === 'other') xml.write('dev.b', xml.indexOf(Buffer.from('dev.a', 'utf16le')), 'utf16le')
    zip.addBuffer(xml, 'AndroidManifest.xml')
    if (dual) {
      zip.addBuffer(
        Buffer.from('sample'),
        'lib/' + (name === 'split' ? 'x86' : 'arm64-v8a') + '/libmarsxlog.so'
      )
      if (name === 'split') zip.addBuffer(Buffer.from('sample'), 'lib/x86/libhitoolsdemo.so')
    }
    if (name === 'split') zip.addBuffer(Buffer.from('marker'), 'assets/jiagu_data.bin')
    zip.end()
    await write('installed-' + name, await buffer(zip.outputStream))
  }
  await write(
    'installed-paths',
    'package:/data/app/dev.a/base.apk\n' + (split ? 'package:/data/app/dev.a/split_config.en.apk\n' : '')
  )
}
test('ADB APK analysis from the menu includes a split-only marker and returns to the selected app', async () => {
  await installedFixture()
  await tab('应用')
  await selectFirst()
  await text('First').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '分析应用' }).click()
  const view = page.locator('.apk-page:visible')
  await view.getByText(/共 2 个 APK/).waitFor()
  await view.getByRole('tab', { name: '加固检测' }).click()
  await view.getByText('apktoolplus', { exact: true }).waitFor()
  await view.getByText(/split_config.en.apk \/ assets/).waitFor()
  await view.getByRole('button', { name: '返回应用列表' }).click()
  await panel
    .getByRole('status')
    .getByText(/dev\.a/)
    .waitFor()
  await installedFixture(false)
  await runAppAction('分析应用')
  await view.locator('.apk-footer').getByText('dev.a.apk', { exact: true }).waitFor()
  assert.equal(await view.getByText(/共 2 个 APK/).count(), 0)
  assert.equal(
    (await readdir(dir)).some((n) => n.startsWith('.hitools-apk-')),
    false
  )
})
test('ADB APK split export publishes one complete archive and keeps an existing file on failure', async () => {
  await installedFixture()
  await saveToOutput()
  const result = await run('review', 'exportApk', 'dev.a', '0')
  assert.match(result, /2 个 APK/)
  const { fromBufferPromise } = await import('yauzl')
  const { buffer } = await import('node:stream/consumers')
  const zip = await fromBufferPromise(await readFile(file('output')))
  assert.equal(zip.entryCount, 2)
  for await (const e of zip.eachEntry()) {
    const expected = e.fileName === 'base.apk' ? 'installed-base' : 'installed-split'
    assert.deepEqual(await buffer(await zip.openReadStreamPromise(e)), await readFile(file(expected)))
  }
  zip.close()
  await write('output', 'previous')
  await write('fail-apk')
  await assert.rejects(run('review', 'exportApk', 'dev.a', '0'))
  assert.equal(await read('output'), 'previous')
  assert.equal(
    (await readdir(dir)).some((n) => n.startsWith('.hitools-')),
    false
  )
})
test('ADB APK cancellation stops extraction and multi-selection cannot start analysis', async () => {
  await installedFixture()
  await selectPair()
  await checkAppAction('分析应用', 'absent')
  await text('First').click()
  await write('wait-apk')
  try {
    await runAppAction('分析应用')
    await until(async () => (await readdir(dir)).includes('pulling-apk'))
    await page.getByRole('button', { name: '取消分析' }).click()
    await page.getByText('选择安装包', { exact: true }).waitFor()
    await until(async () => !(await readdir(dir)).some((n) => n.startsWith('.hitools-apk-')))
    assert.doesNotMatch(await read('commands'), /^pull .*split_config/m)
    await page.getByRole('button', { name: '返回应用列表', exact: true }).click({ timeout: 1800 })
    await text('First').waitFor()
  } finally {
    await rm(file('wait-apk'), { force: true })
  }
})

test('ADB APK split replacement with identical paths and size during the picker aborts before pull', async () => {
  await installedFixture()
  await app.evaluate(({ dialog }, dir) => {
    globalThis.beforePicker = dialog.showSaveDialog
    dialog.showSaveDialog = async (_, options) => {
      globalThis.splitName = options.defaultPath
      process.getBuiltinModule('node:fs').writeFileSync(dir + '/new-inode', '')
      return { canceled: false, filePath: dir + '/output' }
    }
  }, dir)
  try {
    await assert.rejects(run('review', 'exportApk', 'dev.a', '0'), /变化/)
    assert.equal(await app.evaluate(() => globalThis.splitName), 'First-dev.a-1.0.apks')
    assert.doesNotMatch(await read('commands'), /^pull /m)
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = globalThis.beforePicker
      delete globalThis.beforePicker
      delete globalThis.splitName
    })
  }
})
test('ADB APK list view refuses a stale session and displays a retryable transfer error', async () => {
  await installedFixture()
  await tab('应用')
  await text('First').waitFor()
  await panel.getByTitle('列表视图').click()
  await assert.rejects(
    page.evaluate(() =>
      window.desktop.adb.readApk(crypto.randomUUID(), {
        serial: 'review',
        user: '0',
        pkg: 'dev.a',
        sessionId: -1
      })
    ),
    /列表已变化/
  )
  assert.doesNotMatch(await read('commands'), /^pull /m)
  await write('fail-apk')
  await text('dev.a').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '分析应用' }).click()
  await page.locator('.apk-page:visible [role=alert]').waitFor()
  await page.getByRole('button', { name: '返回应用列表' }).click()
  await text('dev.a').waitFor()
  assert.equal(
    (await readdir(dir)).some((n) => n.startsWith('.hitools-apk-')),
    false
  )
})

const saveRules = (rules) =>
  page.evaluate(async (rules) => {
    const api = window.desktop.manageApkRules
    const { center } = await api({ op: 'list' })
    return (await api({ op: 'save', rules, customId: center.customId })).error
  }, rules)

test('device statistics isolates failures, reuses unchanged splits and links to APK details', async () => {
  await installedFixture()
  await nav('应用统计')
  const stats = page.locator('.app-stats:visible')
  await stats.getByLabel('扫描模式', { exact: true }).selectOption('full')
  const click = (name) => stats.getByRole('button', { name, exact: true }).click()
  await click('开始扫描')
  await stats.getByText('扫描完成', { exact: true }).waitFor({ timeout: 14000 })
  await stats.getByText('失败 1', { exact: true }).waitFor()
  await click('加固分析')
  await click('apktoolplus 1 100%')
  assert.match(await stats.locator('.stat-detail .stat-summary').innerText(), /jiagu_data/)
  await stats.getByText('dev.a', { exact: true }).click()
  await click('查看 APK 详情')
  await page
    .locator('.apk-page:visible')
    .getByText(/共 2 个 APK/)
    .waitFor()
  await page.getByRole('button', { name: '返回应用统计' }).click()
  await write('commands')
  await click('增量扫描')
  await stats.getByText('缓存 1', { exact: true }).waitFor()
  await stats.getByText('扫描完成', { exact: true }).waitFor()
  assert.equal(
    (await read('commands')).split('\n').filter((l) => l.includes('pull ') && l.includes('base.apk')).length,
    1
  )
  await click('清空结果')
  await stats.getByRole('button', { name: '开始扫描' }).waitFor()
  assert.equal(await stats.locator('.stat-columns').count(), 0)
  await click('开始扫描')
  await stats.getByText('扫描完成', { exact: true }).waitFor()
  await stats.getByText('缓存 1', { exact: true }).waitFor()
  await click('清除缓存')
  await dialog().getByText('确定', { exact: true }).click()
  await stats.getByRole('button', { name: '开始扫描' }).waitFor()
})

async function statsFixture() {
  await installedFixture(true, true)
  await nav('应用统计')
  const root = page.locator('.app-stats:visible')
  await root.getByLabel('扫描模式', { exact: true }).selectOption('full')
  const click = (name) => root.getByRole('button', { name, exact: true }).click()
  const finish = () => root.getByText('扫描完成', { exact: true }).waitFor({ timeout: 12000 })
  const scope = (mode) => root.getByLabel('扫描范围').selectOption(mode)
  return { root, click, finish, scope }
}
test('device statistics counts a shared SDK once per app, rematches local rules and exports membership', async () => {
  const { root, click, finish, scope } = await statsFixture()
  await click('开始扫描')
  await finish()
  await click('Mars 2 100%')
  assert.deepEqual(await root.locator('.stat-package strong').allTextContents(), ['First', 'Second'])
  const search = root.getByRole('searchbox')
  await search.fill('dev.b')
  await click('Mars 2 100%')
  assert.deepEqual(await root.locator('.stat-package strong').allTextContents(), ['Second'])
  await search.fill('')
  try {
    assert.equal(await saveRules([{ type: 0, name: 'libhitoolsdemo.so', label: 'Demo SDK' }]), undefined)
    await write('commands')
    await click('增量扫描')
    await finish()
    await root.getByText('重匹配 2', { exact: true }).waitFor()
    assert.doesNotMatch(await read('commands'), /^pull /m)
    await click('Demo SDK 1 50%')
    await root.locator('.stat-list .stat-group').filter({ hasText: 'Demo SDK' }).locator('svg').waitFor()
    await root.locator('.stat-list .stat-group').filter({ hasText: 'Mars' }).locator('img').waitFor()
    assert.deepEqual(await root.locator('.stat-package strong').allTextContents(), ['First'])
    await click('Mars 2 100%')
    if (process.env.HITOOLS_STATS_SCREENSHOT)
      await page.screenshot({ path: process.env.HITOOLS_STATS_SCREENSHOT, scale: 'css' })
    await app.evaluate(({ dialog }, dir) => {
      dialog.showSaveDialog = async (_, options) => ({
        canceled: false,
        filePath: dir + '/' + options.defaultPath
      })
    }, dir)
    await click('导出 JSON')
    await until(async () => (await readdir(dir)).includes('app-stats.json'))
    assert.deepEqual(JSON.parse(await read('app-stats.json')).groups.sdk[0].apps, ['dev.a', 'dev.b'])
    await click('导出 CSV')
    await until(async () => (await readdir(dir)).includes('app-stats.csv'))
    assert.match(await read('app-stats.csv'), /Demo SDK.*50%.*dev.a/)
    await scope('manual')
    await dialog()
      .getByText(/First dev.a/)
      .click()
    await dialog().getByText('确定', { exact: true }).click()
    await write('new-inode')
    await write('commands')
    await click('开始扫描')
    await finish()
    await click('Mars 1 100%')
    assert.match(await read('commands'), /^pull .*split_config/m)
    assert.doesNotMatch(await read('commands'), /^pull .*dev.b/m)
  } finally {
    await saveRules([])
  }
})
test('device statistics pauses, rejects profile changes, resumes after reconnect and cancels active pulls', async () => {
  const { root, click, finish } = await statsFixture()
  await click('清除缓存')
  await dialog().getByText('确定', { exact: true }).click()
  try {
    await write('wait-apk')
    await click('开始扫描')
    await until(async () => (await readdir(dir)).includes('pulling-apk'))
    await click('暂停')
    await root.getByText('已暂停', { exact: true }).waitFor()
    await write('user', '10')
    await click('继续扫描')
    await root.getByText('扫描中断', { exact: true }).waitFor()
    assert.match(await root.getByRole('alert').innerText(), /Android 用户/)
    await write('user', '0')
    await rm(file('pulling-apk'))
    await click('继续扫描')
    await until(async () => (await readdir(dir)).includes('pulling-apk'))
    await write('reused')
    await rm(file('wait-apk'))
    await root.getByText('扫描中断', { exact: true }).waitFor()
    await rm(file('reused'))
    await click('刷新设备')
    await click('继续扫描')
    await finish()
    await click('Mars 2 100%')
    await write('new-inode')
    await rm(file('pulling-apk'))
    await write('wait-apk')
    await click('增量扫描')
    await until(async () => (await readdir(dir)).includes('pulling-apk'))
    await click('取消')
    await root.getByText('已取消', { exact: true }).waitFor()
    await until(async () => !(await readdir(dir)).some((n) => n.startsWith('.hitools-apk-')))
  } finally {
    await rm(file('wait-apk'), { force: true })
  }
})

test('device statistics defaults to user apps and explains both modes without changing the scan', async () => {
  await installedFixture(true, true)
  await nav('应用统计')
  const root = page.locator('.app-stats:visible')
  const mode = root.getByLabel('扫描模式', { exact: true })
  const scope = root.getByLabel('扫描范围')
  assert.equal(await scope.inputValue(), 'user')
  assert.equal(await mode.inputValue(), 'quick')
  const hint = root.getByRole('status')
  assert.match(await hint.innerText(), /快速扫描.*SDK/)
  await mode.selectOption('full')
  assert.match(await hint.innerText(), /完整扫描.*加固/)
  await root.getByRole('button', { name: '开始扫描' }).click()
  await root.getByText('扫描完成', { exact: true }).waitFor({ timeout: 12000 })
  await root.getByRole('button', { name: 'Mars 2 100%' }).click()
  const trigger = root.getByRole('button', { name: '扫描模式说明' })
  await trigger.click()
  const help = root.getByRole('region', { name: '扫描模式对比' })
  assert.match(await help.innerText(), /快速扫描[\s\S]*不传输.*APK/)
  assert.match(await help.innerText(), /完整扫描[\s\S]*DEX[\s\S]*加固/)
  const buttonBox = await trigger.boundingBox()
  const panelBox = await help.boundingBox()
  assert.ok(panelBox.x >= 0 && panelBox.y >= buttonBox.y + buttonBox.height)
  await page.keyboard.press('Escape')
  await help.waitFor({ state: 'hidden' })
  assert.equal(await mode.inputValue(), 'full')
  assert.deepEqual(await root.locator('.stat-package strong').allTextContents(), ['First', 'Second'])
})

test('device statistics keeps the original scope and filtered results when the picker is dismissed', async () => {
  const { root, click, finish, scope } = await statsFixture()
  await scope('all')
  await click('开始扫描')
  await finish()
  await root.getByRole('searchbox').fill('dev.b')
  await click('Mars 2 100%')
  for (const action of ['取消', '关闭', 'Escape']) {
    await scope('manual')
    await dialog()
      .getByText(/First dev.a/)
      .click()
    if (action === 'Escape') await page.keyboard.press('Escape')
    else await dialog().getByRole('button', { name: action }).click()
    await dialog().waitFor({ state: 'hidden' })
    assert.equal(await root.getByLabel('扫描范围').inputValue(), 'all')
    assert.equal(await root.getByRole('searchbox').inputValue(), 'dev.b')
    assert.deepEqual(await root.locator('.stat-package strong').allTextContents(), ['Second'])
  }
})

test('device statistics prevents empty manual selections and preserves an unchanged selection', async () => {
  const { root, click, finish, scope } = await statsFixture()
  await scope('manual')
  const ok = dialog().getByRole('button', { name: '确定' })
  assert.ok(await ok.isDisabled())
  await dialog()
    .getByText(/First dev.a/)
    .click()
  await ok.click()
  await click('开始扫描')
  await finish()
  await click('Mars 1 100%')
  await click('选择应用 (1)')
  await dialog().getByText('清空', { exact: true }).click()
  assert.ok(await ok.isDisabled())
  await dialog().getByText('取消', { exact: true }).click()
  await click('选择应用 (1)')
  await ok.click()
  assert.deepEqual(await root.locator('.stat-package strong').allTextContents(), ['First'])
  await click('清除缓存')
  await dialog().getByRole('button', { name: '确定' }).click()
  await root.getByRole('button', { name: '开始扫描' }).waitFor()
  assert.equal(await root.getByLabel('扫描范围').inputValue(), 'user')
})

test('device statistics quick scan batches manifest and split libraries without pulling APKs, filters categories and isolates caches', async () => {
  await installedFixture(true, true)
  const manifest = (await readFile(new URL('./fixtures/adb-manifest.b64', import.meta.url), 'utf8')).trim()
  const b = Buffer.from(manifest, 'base64')
  b.write('dev.b', b.indexOf(Buffer.from('dev.a', 'utf16le')), 'utf16le')
  await write(
    'fast-rows',
    [
      {
        id: 'dev.a',
        manifest,
        libraries: [
          'lib/x86/libmmkv.so',
          'lib/arm64-v8a/libmmkv.so',
          'lib/x86/libFirebaseCppMessaging.so',
          'lib/x86/libjiagu.so'
        ]
      },
      { id: 'dev.b', manifest: b.toString('base64'), libraries: ['lib/x86/libmmkv.so'] }
    ]
      .map((r) => 'FAST ' + JSON.stringify({ ...r, key: 'test-rev' }))
      .join('\n') + '\n'
  )
  try {
    await nav('应用统计')
    const stats = page.locator('.app-stats:visible')
    const click = (name) => stats.getByRole('button', { name, exact: true }).click()
    const finish = () => stats.getByText('扫描完成', { exact: true }).waitFor({ timeout: 15000 })
    assert.equal(await stats.getByLabel('扫描模式', { exact: true }).inputValue(), 'quick')
    await click('开始扫描')
    await finish()
    assert.doesNotMatch(await read('commands'), /^pull /m)
    assert.equal((await read('commands')).split('query 0 @features').length, 2)
    await click('MMKV 2 100%')
    await click('加固分析')
    assert.equal(await stats.getByText('安全特征', { exact: true }).count(), 0)
    assert.match(await stats.locator('.stat-counts').innerText(), /疑似加固\s*1.*覆盖率\s*50%/s)
    await click('360加固 1 50%')
    assert.match(await stats.locator('.stat-package').first().innerText(), /疑似/)
    if (process.env.HITOOLS_PACK_SCREENSHOT)
      await page.screenshot({ path: process.env.HITOOLS_PACK_SCREENSHOT, scale: 'css' })
    await stats.locator('.stat-package').first().click()
    assert.match(await stats.locator('.stat-tags').innerText(), /疑似.*lib\/x86\/libjiagu.so/)
    await click('360加固')
    assert.match(await stats.locator('.stat-detail:visible').innerText(), /当前说明仅对应 First/)
    await click('应用列表')
    await stats.locator('.stat-list .stat-package').filter({ hasText: 'dev.b' }).click()
    assert.match(await stats.locator('.stat-tags').innerText(), /未发现加固特征/)
    await click('SDK 统计')
    await stats.getByLabel('SDK 分类').selectOption('推送')
    assert.equal(await stats.locator('.stat-group').count(), 1)
    await stats
      .locator('.stat-columns')
      .getByText(/覆盖 1 个应用 · 50%/)
      .waitFor()
    await stats.getByRole('searchbox').fill('FCM')
    await click('Firebase Cloud Messaging 1 50%')
    assert.deepEqual(await stats.locator('.stat-package strong').allTextContents(), ['First'])
    await write('commands')
    await click('增量扫描')
    await finish()
    await stats.getByText('缓存 2', { exact: true }).waitFor()
    assert.doesNotMatch(await read('commands'), /@features|^pull /m)
    assert.equal(await saveRules([{ type: 11, name: 'libmmkv.so', label: '示例加固' }]), undefined)
    try {
      await click('增量扫描')
      await finish()
      await stats.getByText('重匹配 2', { exact: true }).waitFor()
      await click('加固分析')
      await click('示例加固 2 100%')
      assert.doesNotMatch(await read('commands'), /@features|^pull /m)
    } finally {
      await saveRules([])
    }
    await stats.getByLabel('扫描模式', { exact: true }).selectOption('full')
    await click('开始扫描')
    await finish()
    await click('Mars 2 100%')
    assert.match(await read('commands'), /^pull /m)
  } finally {
    await rm(file('fast-rows'), { force: true })
  }
})

test('device statistics shows matched and fallback icons across views, cache hits and rematches', async () => {
  const { root, click, finish } = await statsFixture()
  const left = root.locator('.stat-list')
  const logo = left.locator('.stat-group').filter({ hasText: 'Mars' }).locator('img')
  await click('开始扫描')
  await finish()
  assert.equal(await logo.count(), 1)
  await logo.evaluate((el) => el.decode())
  const url = await logo.getAttribute('src')
  assert.match(url, /^data:image\/svg\+xml/)
  assert.equal(await root.locator('.stat-detail .stat-summary img').getAttribute('src'), url)
  await click('Native 库')
  const native = left.locator('.stat-group').filter({ hasText: 'libmarsxlog.so' })
  assert.equal(await native.locator('img').getAttribute('src'), url)
  await click('未识别库')
  await left.locator('.stat-group').filter({ hasText: 'libhitoolsdemo.so' }).locator('svg').waitFor()
  await click('应用列表')
  assert.equal(
    await root.getByRole('button', { name: 'Mars', exact: true }).locator('img').getAttribute('src'),
    url
  )
  await click('增量扫描')
  await finish()
  await root.getByText('缓存 2', { exact: true }).waitFor()
  assert.equal(await logo.getAttribute('src'), url)
})

test('device statistics uses inventory icons in the picker, membership, app list and details', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XwN6AAAAAElFTkSuQmCC'
  await write(
    'packages',
    [
      { id: 'dev.a', label: 'First', icon: png },
      { id: 'dev.b', label: 'Second', icon: 'AAAA' }
    ]
      .map((a) => 'APP ' + JSON.stringify({ ...a, enabled: true, system: false }))
      .join('\n') + '\n'
  )
  const { root, scope, click, finish } = await statsFixture()
  await scope('manual')
  const picker = dialog().locator('.stat-picker section')
  await picker.waitFor()
  assert.equal(await picker.locator('img').count(), 3)
  const source = 'data:image/png;base64,' + png
  const check = async (row) => {
    const image = row.locator('img')
    assert.equal(await image.getAttribute('src'), source)
    await image.evaluate((el) => el.decode())
  }
  await check(picker.locator('label').first())
  const fallback = await picker.locator('img').last().getAttribute('src')
  assert.notEqual(fallback, source)
  await until(async () => (await picker.locator('img').nth(1).getAttribute('src')) === fallback)
  await picker.getByText(/First dev.a/).click()
  await dialog().getByRole('button', { name: '确定' }).click()
  await click('开始扫描')
  await finish()
  await click('Mars 1 100%')
  await check(root.locator('.stat-detail .stat-package'))
  await click('应用列表')
  await check(root.locator('.stat-list .stat-package'))
  await check(root.locator('.stat-detail .stat-summary'))
  await click('增量扫描')
  await finish()
  await click('Mars 1 100%')
  await check(root.locator('.stat-detail .stat-package'))
})

async function longStatsFixture() {
  const packages = Array.from({ length: 150 }, (_, i) => ({
    id: 'd.a' + i.toString(36).padStart(2, '0'),
    label: 'Sample ' + String(i).padStart(3, '0'),
    enabled: true,
    system: false
  }))
  await write('packages', packages.map((a) => 'APP ' + JSON.stringify(a)).join('\n') + '\n')
  await nav('应用统计')
  return { root: page.locator('.app-stats:visible'), packages }
}
const scrollEnd = (list) => list.evaluate((el) => (el.scrollTop = el.scrollHeight))

test('device statistics virtual picker preserves offscreen selections and selects all matches', async () => {
  const { root } = await longStatsFixture()
  await root.getByLabel('扫描范围').selectOption('manual')
  const list = dialog().locator('.stat-picker section')
  const first = list.getByRole('checkbox', { name: /Sample 000/ })
  await first.check()
  assert.ok((await list.getByRole('checkbox').count()) < 40)
  await scrollEnd(list)
  await list.getByRole('checkbox', { name: /Sample 149/ }).check()
  assert.equal(await first.count(), 0)
  const search = dialog().getByRole('searchbox')
  await search.fill('Sample 0')
  assert.ok(await first.isChecked())
  await dialog().getByText('全选当前结果').click()
  await dialog().getByRole('button', { name: '确定' }).click()
  await root.getByRole('button', { name: '选择应用 (101)' }).waitFor()
})

test('device statistics virtualizes large groups, app membership, app details and filtered lists', async () => {
  const { root, packages } = await longStatsFixture()
  const manifest = Buffer.from(
    await readFile(new URL('./fixtures/adb-manifest.b64', import.meta.url), 'utf8'),
    'base64'
  )
  const offset = manifest.indexOf(Buffer.from('dev.a', 'utf16le'))
  // One shared SDK and 3,367 distinct native libraries spread across two apps.
  const paths = Array.from({ length: 3367 }, (_, i) => 'lib/x86/libtest' + String(i).padStart(4, '0') + '.so')
  const features = packages.map(({ id }, i) => {
    const xml = Buffer.from(manifest)
    xml.write(id, offset, 'utf16le')
    const libraries = ['lib/x86/libmmkv.so']
    if (i === 0) libraries.push(...paths.slice(0, 1700))
    if (i === 149) libraries.push(...paths.slice(1700))
    return 'FAST ' + JSON.stringify({ id, key: 'test-rev', manifest: xml.toString('base64'), libraries })
  })
  await write('fast-rows', features.join('\n') + '\n')
  try {
    await root.getByLabel('扫描范围').selectOption('manual')
    await dialog().getByRole('searchbox').fill('Sample')
    await dialog().getByText('全选当前结果').click()
    await dialog().getByRole('button', { name: '确定' }).click()
    const click = (name) => root.getByRole('button', { name, exact: true }).click()
    await click('开始扫描')
    await root.getByText('扫描完成', { exact: true }).waitFor({ timeout: 25000 })
    await click('Native 库')
    await root.getByText('Native 库 · 3368', { exact: true }).waitFor()
    assert.equal(await root.getByText('加载更多').count(), 0)
    const left = root.locator('.stat-list')
    const right = root.locator('.stat-detail')
    assert.ok((await left.locator('.stat-group').count()) < 40)
    await left.evaluate((el) => (el.scrollTop = el.scrollHeight / 2))
    await left.getByText('libtest1683.so').waitFor()
    await scrollEnd(left)
    await left.getByText('libtest3366.so').click()
    assert.equal(await left.getByText('libmmkv.so').count(), 0)
    await right.getByText('Sample 149').waitFor()
    const search = root.getByRole('searchbox')
    await search.fill('libtest0')
    await left.getByText('libtest0000.so').waitFor()
    assert.equal(await left.evaluate((el) => el.scrollTop), 0)
    await click('SDK 统计')
    await click('MMKV 150 100%')
    assert.ok((await right.locator('.stat-package').count()) < 40)
    await scrollEnd(right)
    await right.getByText('Sample 149').click()
    await click('‹ 返回使用列表')
    await right.getByText('Sample 149').waitFor()
    await click('应用列表')
    assert.ok((await left.locator('.stat-package').count()) < 40)
    await scrollEnd(left)
    await left.getByText('Sample 149').click()
    await right.getByRole('heading', { name: 'Sample 149' }).waitFor()
    const tags = right.locator('.stat-tag')
    const first = await right.getByText('libtest1700.so', { exact: true }).boundingBox()
    const second = await right.getByText('libtest1701.so', { exact: true }).boundingBox()
    assert.equal(first.y, second.y)
    assert.ok((await tags.count()) < 120)
    await scrollEnd(right)
    await right.getByRole('button', { name: 'libtest3366.so', exact: true }).last().click()
    await left.locator('[aria-pressed=true]').getByText('libtest3366.so').waitFor()
    assert.ok((await left.evaluate((el) => el.scrollTop)) > 0)
  } finally {
    await rm(file('fast-rows'), { force: true })
  }
})

test('device statistics displays SDK and native details and drafts a custom rule from unknown libraries', async () => {
  const { root, click, finish } = await statsFixture()
  await click('开始扫描')
  await finish()
  await click('Mars 2 100%')
  const header = root.locator('.stat-detail:visible .stat-summary')
  assert.match(await header.innerText(), /Tencent/)
  assert.match(await header.innerText(), /微信/)
  await click('Native 库')
  await root.locator('.stat-list').getByText('libmarsxlog.so').click()
  assert.match(await header.innerText(), /Mars/)
  assert.match(await header.innerText(), /微信/)
  await click('未识别库')
  await root.locator('.stat-list').getByText('libhitoolsdemo.so').click()
  await click('添加自定义规则')
  assert.equal(await dialog().getByLabel('匹配特征').inputValue(), 'libhitoolsdemo.so')
  assert.equal(await dialog().getByLabel('规则类型', { exact: true }).inputValue(), '0')
  await dialog().getByLabel('SDK 名称', { exact: true }).fill('Demo from stats')
  await dialog().getByRole('button', { name: '保存', exact: true }).click()
  await dialog().getByText('下次扫描将应用新规则').waitFor()
  await dialog().getByRole('button', { name: '关闭', exact: true }).click()
  await root.locator('.stat-list').getByText('libhitoolsdemo.so').waitFor()
  await click('增量扫描')
  await finish()
  await click('SDK 统计')
  await click('Demo from stats 1 50%')
  assert.match(await header.innerText(), /自定义规则/)
})

test('device statistics keeps the edited library when later batches reorder the default selection', async () => {
  const { root, packages } = await longStatsFixture()
  const manifest = Buffer.from(
    await readFile(new URL('./fixtures/adb-manifest.b64', import.meta.url), 'utf8'),
    'base64'
  )
  const offset = manifest.indexOf(Buffer.from('dev.a', 'utf16le'))
  const click = (name) => root.getByRole('button', { name, exact: true }).click()
  const features = packages.map(({ id }, i) => {
    const xml = Buffer.from(manifest)
    xml.write(id, offset, 'utf16le')
    const libraries =
      i < 16
        ? [...(i === 0 ? ['lib/x86/libaa.so'] : []), 'lib/x86/libapp.so', 'lib/x86/libflutter.so']
        : ['lib/x86/libapp.so']
    return 'FAST ' + JSON.stringify({ id, key: 'test-rev', manifest: xml.toString('base64'), libraries })
  })
  await click('清除缓存')
  await dialog().getByText('确定', { exact: true }).click()
  await write('fast-rows', features.join('\n') + '\n')
  await write('hold-features', packages[16].id)
  try {
    await root.getByLabel('扫描范围').selectOption('manual')
    await dialog().getByRole('searchbox').fill('Sample 0')
    await dialog().getByText('全选当前结果').click()
    await dialog().getByText('确定', { exact: true }).click()
    await click('开始扫描')
    await click('未识别库')
    await click('添加自定义规则')
    await dialog().getByLabel('SDK 名称', { exact: true }).fill('Unsaved name')
    await rm(file('hold-features'))
    await root.getByText('扫描完成', { exact: true }).waitFor({ timeout: 14000 })
    assert.equal(await dialog().count(), 1)
    assert.equal(await dialog().getByLabel('匹配特征').inputValue(), 'libaa.so')
    assert.equal(await dialog().getByLabel('SDK 名称', { exact: true }).inputValue(), 'Unsaved name')
    await dialog().getByRole('button', { name: '关闭', exact: true }).click()
  } finally {
    await rm(file('hold-features'), { force: true })
    await rm(file('fast-rows'), { force: true })
  }
})

test('device statistics filters ambiguous library details and keeps global coverage', async () => {
  await installedFixture(true, true)
  const manifest = (await readFile(new URL('./fixtures/adb-manifest.b64', import.meta.url), 'utf8')).trim()
  const b = Buffer.from(manifest, 'base64')
  b.write('dev.b', b.indexOf(Buffer.from('dev.a', 'utf16le')), 'utf16le')
  await write(
    'fast-rows',
    [
      { id: 'dev.a', manifest, libraries: ['lib/x86/libapp.so', 'lib/x86/libflutter.so'] },
      { id: 'dev.b', manifest: b.toString('base64'), libraries: ['lib/x86/libapp.so'] }
    ]
      .map((row) => 'FAST ' + JSON.stringify({ ...row, key: 'test-rev' }))
      .join('\n') + '\n'
  )
  try {
    await nav('应用统计')
    const root = page.locator('.app-stats:visible')
    const click = (name) => root.getByRole('button', { name, exact: true }).click()
    await click('开始扫描')
    await root.getByText('扫描完成', { exact: true }).waitFor()
    await click('Native 库')
    const header = root.locator('.stat-detail:visible .stat-summary')
    assert.match(await header.innerText(), /归属不一致/)
    await root.getByRole('searchbox').fill('dev.a')
    assert.match(await header.innerText(), /Flutter/)
    assert.match(await header.innerText(), /2 个应用 · 覆盖率 100%/)
    await root.getByRole('searchbox').fill('dev.b')
    assert.match(await header.innerText(), /未识别库/)
    await root.getByRole('searchbox').fill('')
    await root.locator('.stat-detail:visible .stat-package').first().click()
    await root.locator('.stat-detail:visible .stat-tag').filter({ hasText: 'libapp.so' }).first().click()
    assert.match(await header.innerText(), /Flutter/)
    await click('查看全部说明')
    assert.match(await header.innerText(), /归属不一致/)
    await click('应用列表')
    await write('commands')
    await click('重新分析此应用')
    await root.getByText('已重新分析 First', { exact: true }).waitFor()
    assert.doesNotMatch(await read('commands'), /^pull /m)
    assert.equal((await read('known-keys')).trim(), 'dev.a')
  } finally {
    await rm(file('fast-rows'), { force: true })
  }
})

test('device statistics repairs legacy detection evidence for only the selected application', async () => {
  const { root, click, finish } = await statsFixture()
  await click('清除缓存')
  await dialog().getByText('确定', { exact: true }).click()
  await click('开始扫描')
  await finish()
  await page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('hitools-app-statistics')
      req.onsuccess = () => resolve(req.result)
    })
    const tx = db.transaction('packages', 'readwrite')
    const req = tx.objectStore('packages').openCursor()
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) return
      const record = cursor.value
      if (record.info.packageName === 'dev.a') {
        delete record.data.detectionNotes
        record.sdk = 'legacy'
        cursor.update(record)
      }
      cursor.continue()
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = reject
    })
    db.close()
  })
  await click('增量扫描')
  await finish()
  await click('加固分析')
  const header = root.locator('.stat-detail:visible .stat-summary')
  assert.match(await header.innerText(), /重新分析/)
  await root.locator('.stat-detail:visible .stat-package').first().click()
  await write('commands')
  await click('重新分析此应用')
  await root.getByText('已重新分析 First', { exact: true }).waitFor({ timeout: 10000 })
  assert.doesNotMatch(await read('commands'), /pull .*dev\.b/)
  assert.match(await read('commands'), /pull .*dev\.a/)
  await write('user', '10')
  try {
    await click('重新分析此应用')
    await root.getByRole('alert').filter({ hasText: '已保留原结果' }).waitFor()
  } finally {
    await write('user', '0')
  }
  await click('‹ 返回使用列表')
  assert.match(await header.innerText(), /jiagu_data/)
  await click('增量扫描')
  await finish()
  await root.getByText('缓存 2', { exact: true }).waitFor()
  await click('加固分析')
  assert.match(await header.innerText(), /jiagu_data/)
})

test('device statistics isolates a malformed feature row and keeps the next app in the same batch', async () => {
  await installedFixture(true, true)
  await nav('应用统计')
  const root = page.locator('.app-stats:visible')
  const click = (name) => root.getByRole('button', { name, exact: true }).click()
  await click('清除缓存')
  await dialog().getByText('确定', { exact: true }).click()
  const b = Buffer.from(
    await readFile(new URL('./fixtures/adb-manifest.b64', import.meta.url), 'utf8'),
    'base64'
  )
  b.write('dev.b', b.indexOf(Buffer.from('dev.a', 'utf16le')), 'utf16le')
  const rows = [
    { id: 'dev.a', libraries: [], manifest: '' },
    { id: 'dev.b', libraries: ['lib/x86/libmmkv.so'], manifest: b.toString('base64') }
  ]
  try {
    await write(
      'fast-rows',
      rows.map((row) => 'FAST ' + JSON.stringify({ ...row, key: 'test-rev' })).join('\n') + '\n'
    )
    await click('开始扫描')
    await root
      .locator('.stat-progress b')
      .filter({ hasText: /扫描完成|扫描中断/ })
      .waitFor()
    assert.equal(await root.locator('.stat-progress b').innerText(), '扫描完成')
    await click('MMKV 1 100%')
    await root.locator('.stat-package').getByText('Second').waitFor()
    await click('失败 1')
    await root.getByText(/快速扫描数据异常/).waitFor()
  } finally {
    await rm(file('fast-rows'), { force: true })
  }
})

test('device statistics reads live features after a temporary inventory outage but rejects changed revisions', async () => {
  const manifest = (await readFile(new URL('./fixtures/adb-manifest.b64', import.meta.url), 'utf8')).trim()
  const row = { id: 'dev.a', libraries: [], manifest, key: 'new-revision' }
  const inventory = () => page.evaluate(() => window.desktop.adb.run('review', 'scanApps'))
  const features = ({ user, sessionId }) =>
    page.evaluate(
      ([user, session]) => window.desktop.adb.run('review', 'scanFeatures', user, '["dev.a"]', session),
      [user, String(sessionId)]
    )
  await write('fast-rows', 'FAST ' + JSON.stringify(row) + '\n')
  try {
    const initial = await inventory()
    assert.ok(initial.rows.find((app) => app.id === row.id)?.key)
    assert.match((await features(initial))[0].error, /应用已变化/)
    await write('service-error')
    const basic = await inventory()
    assert.equal(basic.rows.find((app) => app.id === row.id).key, undefined)
    await rm(file('service-error'))
    const [result] = await features(basic)
    assert.equal(result.error, undefined)
    assert.equal(result.manifest, manifest)
  } finally {
    await rm(file('service-error'), { force: true })
    await rm(file('fast-rows'), { force: true })
  }
})

test('log lab selects restarted apps, navigates highlights, edits saved filters and inspects JSON', async () => {
  await write('ps', '42 10001 u0_a1 2048 00:00:12 dev.a:push\n')
  await write(
    'initial-log',
    Buffer.concat([
      logPacket('{"token":"abc","ok":true}', { pid: 42, tag: 'Api' }),
      logPacket('token expired', { pid: 88, uid: 10001, tag: 'Api' }),
      logPacket('token heartbeat', { pid: 42, tag: 'Health' }),
      logPacket('ignore', { pid: 55, uid: 110001, tag: 'Other' })
    ])
  )
  await tab('日志')
  await button('选择日志应用').click()
  await dialog().getByPlaceholder('搜索应用名称或包名').fill('dev.a')
  await dialog().getByRole('button', { name: /First/ }).click()
  await panel.getByText('3 / 4 条').waitFor()
  const q = panel.getByPlaceholder('过滤', { exact: true })
  await q.fill('token -tag:Health')
  await panel.getByText('2 / 4 条').waitFor()
  await button('下一个匹配').click()
  await panel.locator('.log-current mark').first().waitFor()
  await panel.locator('.log-current .luna-logcat-message').dblclick()
  await dialog().getByText('JSON', { exact: true }).waitFor()
  assert.match(await dialog().locator('pre').textContent(), /\n  "ok": true/)
  await page.keyboard.press('Escape')
  await button('正则表达式').click()
  await q.fill('[')
  await panel.getByText(/正则表达式无效/).waitFor()
  await q.fill('token\\s+expired')
  await panel.getByText('1 / 4 条').waitFor()
  await button('常用过滤').click()
  await dialog().getByPlaceholder('过滤条件名称').fill('会话失效')
  await dialog().getByRole('button', { name: '保存当前条件' }).click()
  await button('重置过滤').click()
  await panel.getByText('4 / 4 条').waitFor()
  await button('常用过滤').click()
  await dialog().getByRole('button', { name: '会话失效', exact: true }).click()
  await panel.getByText('1 / 4 条').waitFor()
  await button('重置过滤').click()
  await text('token expired').click({ button: 'right' })
  await moreItem('排除此标签').click()
  await panel.getByText('2 / 4 条').waitFor()
})
test('log lab folds crashes, jumps between incidents and highlights without filtering', async () => {
  await write(
    'initial-log',
    Buffer.concat([
      logPacket('FATAL EXCEPTION: main', { tag: 'AndroidRuntime', priority: 6 }),
      logPacket('Process: dev.a, PID: 123', { tag: 'AndroidRuntime', priority: 6 }),
      logPacket('java.lang.IllegalStateException: token expired', { tag: 'AndroidRuntime', priority: 6 }),
      logPacket('  at dev.a.Main.run(Main.java:11)', { tag: 'AndroidRuntime', priority: 6 }),
      logPacket('network connected', { tag: 'Net' }),
      logPacket('ANR in dev.a', { tag: 'ActivityManager', priority: 6 }),
      logPacket('Reason: Input dispatching timed out', { tag: 'ActivityManager', priority: 6 })
    ])
  )
  await tab('日志')
  await panel.getByText('7 / 7 条').waitFor()
  await button('高亮与排除').click()
  await dialog().getByLabel('高亮关键词').fill('main,network')
  await dialog().getByRole('button', { name: '确定' }).click()
  await panel.getByText('7 / 7 条').waitFor()
  assert.ok((await panel.locator('mark').count()) >= 2)
  await button('只看异常').click()
  await panel.getByText('6 / 7 条').waitFor()
  await button('下一个异常').click()
  await panel
    .locator('.log-current')
    .getByText(/FATAL EXCEPTION/)
    .waitFor()
  await panel.getByRole('button', { name: '展开 Java 堆栈' }).click()
  await panel
    .getByText(/Main.java:11/)
    .first()
    .waitFor()
  await button('下一个异常').click()
  await panel
    .locator('.log-current')
    .getByText(/ANR in dev.a/)
    .waitFor()
})

test('log lab follows the foreground, scrolls without losing an anchor and inspects XML', async () => {
  const packets = Array.from({ length: 460 }, (_, i) =>
    logPacket('request ' + i + '  ·  GET /api/records?page=' + i, { pid: 1, tag: 'HttpClient', priority: 4 })
  )
  packets.push(logPacket('<view><size>42</size></view>', { pid: 1, tag: 'Layout' }))
  await write('initial-log', Buffer.concat(packets))
  await write('waitlog')
  await write('delayed-log', logPacket('updated', { pid: 1 }))
  await tab('日志')
  await button('选择日志应用').click()
  await dialog().getByRole('button', { name: '跟随前台' }).click()
  await panel.getByText('461 / 461 条').waitFor()
  await until(async () => (await panel.getByPlaceholder('包名', { exact: true }).inputValue()) === 'dev.a')
  const viewport = panel.locator('.luna-virtual-list')
  const last = text('<view><size>42</size></view>')
  await last.waitFor()
  await last.dblclick()
  await dialog().getByText('XML', { exact: true }).waitFor()
  assert.match(await dialog().locator('pre').textContent(), /\n  <size>/)
  await page.keyboard.press('Escape')
  await viewport.evaluate((el) => {
    el.scrollTop = 0
  })
  await button('恢复跟随').waitFor()
  await rm(file('waitlog'))
  await panel.getByText('462 / 462 条').waitFor()
  assert.equal(await viewport.evaluate((el) => el.scrollTop), 0)
  assert.ok((await viewport.locator('.luna-logcat-entry').count()) < 100)
  await button('滚动到底部').click()
  await text('updated').waitFor()
  await button('下一个匹配').click()
  await panel
    .locator('.log-current')
    .getByText(/request 0 /)
    .waitFor()
  await button('上一个匹配').click()
  await panel.locator('.log-current').getByText('updated').waitFor()
})

test('log lab handles a single multiline crash, literal highlight jumps and regex over a full buffer', async () => {
  const crash =
    'FATAL EXCEPTION: main\nProcess: dev.a, PID: 42\njava.lang.RuntimeException: multiline marker\n    at dev.a.Main.run(Main.java:4)'
  await write(
    'initial-log',
    Buffer.concat([
      logPacket(crash, { tag: 'AndroidRuntime', priority: 6 }),
      ...Array.from({ length: 9500 }, (_, i) => logPacket('event ' + i))
    ])
  )
  await tab('日志')
  await panel.getByText('9501 / 9501 条').waitFor({ timeout: 12000 })
  await button('上一个异常').click()
  await panel.getByRole('button', { name: '展开 Java 堆栈' }).click()
  await panel
    .getByText(/multiline marker/)
    .first()
    .waitFor()
  await button('正则表达式').click()
  await panel.getByPlaceholder('过滤', { exact: true }).fill('^event 94\\d\\d$')
  await panel.getByText('100 / 9501 条').waitFor()
  await button('下一个匹配').click()
  await panel.locator('.log-current mark').filter({ hasText: 'event 9400' }).waitFor()
})
test('log lab imports offline, filters by time and reopens local favorites', async () => {
  await page.getByLabel('选择设备').selectOption('192.168.0.2:5555')
  await page.getByRole('button', { name: '离线日志' }).click()
  const logs = page.locator('.device-logs')
  const sample =
    '2025-02-03 11:22:33.000 123 44 I Hello: first message\n2025-02-03 11:23:00.000 123 44 I Hello: second message'
  await logs
    .locator('input[type=file]')
    .setInputFiles({ name: 'example.log', mimeType: 'text/plain', buffer: Buffer.from(sample) })
  await logs.getByText('2 / 2 条').waitFor()
  await logs.getByTitle('日志时间范围').click()
  const dialog = page.getByRole('dialog', { name: '日志时间范围' })
  await dialog.getByLabel('开始时间').fill('2025-02-03T11:22:55')
  await dialog.getByRole('button', { name: '确定' }).click()
  await logs.getByText('1 / 2 条').waitFor()
  await logs.getByText('second message').click({ button: 'right' })
  await page.getByText('收藏这条日志', { exact: true }).click()
  await logs.getByTitle('查看收藏日志').click()
  await logs.getByText('1 / 1 条').waitFor()
  await logs.getByText('second message').click({ button: 'right' })
  await page.getByText('取消收藏', { exact: true }).click()
  await logs.getByText('0 / 0 条').waitFor()
})
test('log lab keeps verified system ANRs, uses inline picker and restores each source filter', async () => {
  await write('ps', '42 10001 u0_a1 2048 00:00:12 dev.a\n845 1000 system 2048 00:00:12 system_server\n')
  await write(
    'initial-log',
    Buffer.concat([
      logPacket('app message', { pid: 42, uid: 10001, tag: 'Api' }),
      logPacket('other message', { pid: 88, uid: 10002, tag: 'ApiClient' }),
      ...['ANR in dev.a', 'PID: 42', 'Reason: Input dispatching timed out'].map((x) =>
        logPacket(x, { pid: 845, uid: 1000, tag: 'ActivityManager', priority: 6 })
      )
    ])
  )
  await tab('日志')
  await panel.getByText('5 / 5 条').waitFor()
  const pkg = panel.getByPlaceholder('包名', { exact: true })
  const q = panel.getByPlaceholder('过滤', { exact: true })
  const picker = button('选择日志应用')
  assert.ok((await picker.boundingBox()).x > (await pkg.boundingBox()).x)
  await picker.click()
  await dialog().getByRole('button', { name: /First/ }).click()
  await panel.getByText('4 / 5 条').waitFor()
  await panel.getByText('异常 1').waitFor()
  await panel.locator('.log-package img').waitFor()
  assert.match(await panel.locator('.log-package').getAttribute('title'), /First.*dev.a/)
  await q.fill('message')
  await panel.getByTitle('查看收藏日志').click()
  await q.fill('only favorite')
  await panel.getByTitle('退出收藏').click()
  assert.equal(await pkg.inputValue(), 'dev.a')
  assert.equal(await q.inputValue(), 'message')
  await panel.getByTitle('查看收藏日志').click()
  assert.equal(await q.inputValue(), 'only favorite')
  await panel.getByTitle('退出收藏').click()
  await panel.getByTitle('清除应用过滤').click()
  assert.equal(await pkg.inputValue(), '')
  await q.fill('')
  await text('app message').click({ button: 'right' })
  await moreItem('只看此标签').click()
  await panel.getByText('1 / 5 条').waitFor()
  await panel.getByPlaceholder('标签', { exact: true }).fill('Ap')
  await panel.getByText('2 / 5 条').waitFor()
})
test('log lab keeps one favorite when package metadata is resolved after the click', async () => {
  await write('ps', '123 10001 u0_a1 2048 00:00:12 dev.a\n')
  await hold(() => tab('日志'))
  try {
    await text('preserved').click({ button: 'right' })
    await moreItem('收藏这条日志').click()
    await panel.getByText('收藏 1').waitFor()
  } finally {
    await release()
  }
  await panel.locator('.luna-logcat-package').filter({ hasText: 'dev.a' }).waitFor()
  await panel.getByTitle('已收藏').waitFor()
  await text('preserved').click({ button: 'right' })
  await moreItem('取消收藏').click()
  await panel.getByText('收藏 0').waitFor()
})
test('log lab retains the imported file, scroll position and query across device switches', async () => {
  const logs = page.locator('.device-logs:visible')
  const picker = page.getByLabel('选择设备')
  await picker.selectOption('192.168.0.2:5555')
  await page.getByRole('button', { name: '离线日志', exact: true }).click()
  const buffer = Buffer.from(Array.from({ length: 500 }, (_, i) => 'request ' + i).join('\n'))
  await logs.locator('input[type=file]').setInputFiles({ name: 'review.log', mimeType: 'text/plain', buffer })
  await logs.getByText('500 / 500 条').waitFor()
  const q = logs.getByPlaceholder('过滤', { exact: true })
  await q.fill('request')
  const viewport = logs.locator('.luna-virtual-list')
  await viewport.evaluate((el) => {
    el.scrollTop = 840
  })
  await logs.getByText('恢复跟随').waitFor()
  const first = await logs.locator('.luna-logcat-entry').first().getAttribute('data-id')
  for (const serial of ['review', '192.168.0.2:5555']) {
    await picker.selectOption(serial)
    await logs.getByText('500 / 500 条').waitFor()
    assert.equal(await q.inputValue(), 'request')
    await until(
      async () => (await logs.locator('.luna-logcat-entry').first().getAttribute('data-id')) === first
    )
  }
})
