import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

const dir = await mkdtemp(join(tmpdir(), 'hitools-adb-settings-'))
const sdk = join(dir, 'platform-tools')
const legacy = join(dir, 'adb')
const local = join(sdk, 'adb')
const executablePath = process.env.HITOOLS_EXECUTABLE
// Exercise the real bundled CLI against an isolated ADB server with no hardware.
let serverVersion = '0029'
const requests = []
const server = createServer((socket) =>
  socket.once('data', (data) => {
    const command = data.toString().slice(4)
    requests.push(command)
    if (command === 'host:version') socket.end('OKAY0004' + serverVersion)
    else if (command === 'host:devices-l') socket.end('OKAY0000')
    else socket.destroy()
  })
)
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let app
async function open() {
  app = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + dir],
    env: { ...process.env, ANDROID_HOME: dir, ADB_SERVER_SOCKET: 'tcp:127.0.0.1:' + server.address().port }
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(5000)
  await page.getByRole('navigation').getByRole('button', { name: 'ADB 管理', exact: true }).click()
  await page.getByTitle('ADB 设置').click()
  return page
}
const fake = (version) => `#!/bin/sh
case "$1" in
  version) echo 'Android Debug Bridge version 1.0.41'; echo 'Version ${version}' ;;
  devices) echo 'test offline transport_id:1'; echo 'test2 unauthorized transport_id:2' ;;
  *) exit 1 ;;
esac
`
try {
  await mkdir(sdk)
  await writeFile(legacy, fake('35.0.1'), { mode: 0o755 })
  await writeFile(local, fake('36.0.1'), { mode: 0o755 })
  await writeFile(join(dir, 'adb-path.txt'), legacy)
  const page = await open()
  const dialog = page.getByRole('dialog')
  const path = () => page.evaluate(async () => (await window.desktop.adb.run('', 'devices')).path)
  await dialog.getByText(/自定义 ADB.*35\.0\.1/).waitFor()
  assert.ok(await dialog.getByRole('radio', { name: '自定义路径' }).isChecked())
  await dialog.getByText('自动查找本机 ADB').click()
  await dialog.getByText(/本机 ADB.*36\.0\.1/).waitFor()
  await dialog.getByRole('button', { name: '测试连接' }).click()
  await dialog.getByText(/发现 2 台设备/).waitFor()
  assert.equal(await path(), legacy)
  await dialog.getByRole('radio', { name: '使用内置 ADB' }).click()
  await dialog.getByText(/内置 ADB.*37\.0\.1/).waitFor()
  serverVersion = '0028'
  requests.length = 0
  await dialog.getByRole('button', { name: '测试连接' }).click()
  await dialog
    .getByRole('alert')
    .filter({ hasText: /协议.*41.*40/ })
    .waitFor()
  await dialog.getByText('保存设置').click()
  await dialog.getByRole('button', { name: '保存设置', disabled: false }).waitFor()
  await dialog
    .getByRole('alert')
    .filter({ hasText: /协议.*41.*40/ })
    .waitFor()
  assert.ok(requests.length >= 2)
  assert.deepEqual([...new Set(requests)], ['host:version'])
  serverVersion = '0029'
  await dialog.getByRole('button', { name: '测试连接' }).click()
  await dialog.getByText(/发现 0 台设备/).waitFor()
  assert.equal(await path(), legacy)
  await dialog.getByText('保存设置').click()
  await dialog.waitFor({ state: 'hidden' })
  await app.close()
  const again = await open()
  const reopened = again.getByRole('dialog')
  await reopened.getByText(/内置 ADB.*37\.0\.1/).waitFor()
  await reopened.getByText(/发现 0 台设备/).waitFor()
  await assert.rejects(
    again.evaluate((file) => window.desktop.adb.run('', 'saveAdb', 'custom', file), local),
    /浏览/
  )
  assert.ok(await reopened.getByRole('radio', { name: '使用内置 ADB' }).isChecked())
  await reopened.getByText('自定义路径', { exact: true }).click()
  await reopened.getByText(/自定义 ADB.*35\.0\.1/).waitFor()
  await rm(legacy)
  await reopened.getByText('重新检测').click()
  await reopened.getByRole('alert').waitFor()
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
  }, local)
  await reopened.getByRole('button', { name: '浏览…' }).click()
  await reopened.getByText(/自定义 ADB.*36\.0\.1/).waitFor()
  await reopened.getByText('保存设置').click()
  await reopened.waitFor({ state: 'hidden' })
  assert.equal(await again.evaluate(async () => (await window.desktop.adb.run('', 'devices')).path), local)
  console.log('ADB settings window passed')
} finally {
  server.close()
  await app?.close()
  await rm(dir, { force: true, recursive: true })
}
