import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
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
  await write(source, 'replacement')
  app = await electron.launch({ args: ['.', '--user-data-dir=' + dir] })
  page = await app.firstWindow()
  page.setDefaultTimeout(5000)
  panel = page.locator('.adb [role=tabpanel]:visible')
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    dialog.showMessageBox = async () => ({ response: 0 })
  }, file(source))
})
beforeEach(async () => {
  for (const name of [
    'hold',
    'pending',
    'released',
    'interrupt',
    'new-log',
    'local-race',
    'output',
    'ps',
    'no-uid',
    'slow-scan',
    'scanning'
  ])
    await rm(file(name), { force: true })
  await write('user', '0')
  await write('commands')
  await write('mutations')
  await page.reload()
  await nav('ADB 管理')
  await page.getByLabel('选择设备').selectOption('review')
})
after(async () => {
  await rm(file('hold'), { force: true })
  await rm(file('scanning'), { force: true })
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
test('switching Android users during confirmation cancels uninstall', async () => {
  await tab('应用')
  await text('dev.a').click()
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = () =>
      new Promise((resolve) => {
        globalThis.respond = resolve
      })
  })
  try {
    await button('卸载').click()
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
  await text('dev.a').click()
  await write('user', '10')
  await button('清除数据').click()
  await until(async () => !(await panel.getByRole('status').innerText()).includes('正在执行'))
  assert.equal(await read('mutations'), '')
  assert.match(await panel.getByRole('status').innerText(), /用户/)
})
test('refreshing as a different user requires reselecting even the same package', async () => {
  await tab('应用')
  await text('dev.a').click()
  assert.equal(await button('卸载').isEnabled(), true)
  await write('user', '10')
  await button('刷新').click()
  await panel
    .getByRole('status')
    .getByText(/用户 10/)
    .waitFor()
  assert.equal(await button('卸载').isDisabled(), true)
  assert.equal(await panel.locator('[aria-selected=true]').count(), 0)
})
test('a confirmed operation targets the numeric user owning the displayed list', async () => {
  await write('user', '10')
  await tab('应用')
  await text('dev.a').click()
  await button('禁用').click()
  await until(async () => !!(await read('mutations')))
  assert.equal((await read('mutations')).trim(), 'pm disable-user --user 10 dev.a')
})
test('APK installation explicitly selects the displayed Android user', async () => {
  await write('user', '10')
  await tab('应用')
  await text('dev.a').waitFor()
  await button('安装 APK').click()
  await until(async () => (await read('commands')).includes('install '))
  assert.match(await read('commands'), /^install .*--user 10 /m)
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
test('leaving Files while a preview loads cannot create an invisible modal', async () => {
  await tab('文件')
  await hold(() => text('A.txt').dblclick())
  await tab('进程')
  await release()
  assert.equal(await page.locator('dialog:modal').count(), 0)
  await tab('文件')
  assert.equal(await page.locator('dialog:modal').count(), 0)
})
test('a pending preview never shows A under the newly selected B', async () => {
  await tab('文件')
  await hold(() => text('A.txt').dblclick())
  await text('B.txt').click()
  await release()
  assert.equal(await page.locator('dialog:modal').count(), 0)
  await button('预览').click()
  assert.match(await dialog().locator('pre').innerText(), /B\.txt/)
})
test('late package details from a closed dialog cannot replace the new selection', async () => {
  await tab('应用')
  await text('dev.a').dblclick()
  await hold(() => dialog().getByText('查看系统详情').click())
  await page.keyboard.press('Escape')
  await text('dev.b').dblclick()
  await release()
  assert.match(await dialog().locator('pre').innerText(), /dev\.b/)
  await dialog().getByText('查看系统详情').click()
  await dialog()
    .getByText(/details for .*dev\.b/)
    .waitFor()
})
test('paused Logcat retains its snapshot and does not reconnect on a tab change', async () => {
  await tab('日志')
  await panel.locator('.adb-log div').first().waitFor()
  await button('暂停').click()
  const snapshot = await panel.locator('.adb-log').innerText()
  await tab('进程')
  await text('u0_a1').waitFor()
  await tab('日志')
  await button('继续').waitFor()
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  )
  assert.equal(await panel.locator('.adb-log').innerText(), snapshot)
  assert.equal((await read('commands')).match(/logcat -v/g)?.length, 1)
  const fresh = '12-01 11:12:15.333 123 456 D tag: resumed'
  await write('new-log', fresh)
  await button('继续').click()
  await text(fresh).waitFor()
  assert.deepEqual(await panel.locator('.adb-log div').allTextContents(), [snapshot, fresh])
})
test('switching ADB tabs keeps open shells, but returning from another tool only starts the selected one', async () => {
  await tab('终端')
  const ready = panel.locator('.xterm-rows:visible').getByText('Ready for input')
  await ready.waitFor()
  await button('＋ 新建').click()
  await ready.waitFor()
  await tab('进程')
  await text('u0_a1').waitFor()
  await tab('终端')
  await ready.waitFor()
  assert.equal((await read('commands')).match(/-tt/g)?.length, 2)
  await nav('JSON 格式化')
  await page.locator('.json-workspace:visible').waitFor()
  await write('commands')
  await nav('ADB 管理')
  await ready.waitFor()
  assert.equal((await read('commands')).match(/-tt/g)?.length, 1)
  await button('Shell 1').click()
  await ready.waitFor()
  assert.equal((await read('commands')).match(/-tt/g)?.length, 2)
})
test('returning to a different panel does not reopen hidden shell sessions', async () => {
  await tab('终端')
  await panel.locator('.xterm-rows').getByText('Ready for input').waitFor()
  await tab('进程')
  await text('u0_a1').waitFor()
  await nav('JSON 格式化')
  await page.locator('.json-workspace:visible').waitFor()
  await write('commands')
  await nav('ADB 管理')
  await until(async () => (await read('commands')).includes('ps -A'))
  await text('u0_a1').waitFor()
  assert.doesNotMatch(await read('commands'), /-tt/)
  await tab('终端')
  await panel.locator('.xterm-rows').getByText('Ready for input').waitFor()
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
test('a different UID using the package name cannot be stopped', async () => {
  await write('ps', '1 10002 u0_a2 10 00:00:00 dev.a\n')
  await tab('进程')
  await text('u0_a2').click()
  assert.equal(await button('停止应用').isDisabled(), true)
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
  const logs = panel.locator('.adb-log div')
  await pkg.fill('dev.a')
  await logs.first().waitFor()
  const original = await logs.first().innerText()
  await tab('文件')
  await write('ps', '123 10002 u0_a2 10 00:00:00 dev.b\n')
  const fresh = '12-01 11:13:15.333 123 456 D tag: after reuse'
  await write('new-log', fresh)
  await tab('日志')
  await pkg.fill('dev.b')
  await text(fresh).waitFor()
  assert.deepEqual(await logs.allTextContents(), [fresh])
  await pkg.fill('dev.a')
  assert.deepEqual(await logs.allTextContents(), [original])
})
test('unsubmitted file address prevents actions on the old path until committed or reverted', async () => {
  await tab('文件')
  await text('A.txt').click()
  const path = panel.getByLabel('设备路径')
  await path.fill('/sdcard/another')
  for (const label of ['新建文件夹', '上传', '重命名', '删除', '下载', '复制路径', '预览'])
    assert.equal(await button(label).isDisabled(), true, label)
  await path.press('Escape')
  assert.equal(await path.inputValue(), '/sdcard')
  assert.equal(await button('删除').isEnabled(), true)
  await path.fill('/sdcard/another')
  await path.press('Enter')
  await text('A.txt').waitFor()
  assert.equal(await button('上传').isEnabled(), true)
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
  const logs = panel.locator('.adb-log div')
  await logs.first().waitFor()
  await panel.getByPlaceholder('包名', { exact: true }).fill('dev.a')
  assert.equal(await logs.count(), 0)
  await release()
  await logs.first().waitFor()
  assert.match(await logs.first().innerText(), /preserved/)
})
