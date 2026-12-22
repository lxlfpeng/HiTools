import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

async function setup(t, legacy = false) {
  const dir = await mkdtemp(join(tmpdir(), 'hitools-adb-source-'))
  let app
  const file = (name) => join(dir, name)
  const requests = []
  let serverVersion = 41
  const server = createServer((socket) =>
    socket.once('data', (data) => {
      requests.push(data.toString())
      if (data.toString() !== '000chost:version') return socket.destroy()
      socket.write('OKAY00')
      setTimeout(() => socket.end('04' + serverVersion.toString(16).padStart(4, '0')), 5)
    })
  )
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => {
    try {
      await app?.close()
    } finally {
      server.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
  async function install(sdk, protocol) {
    const path = file(sdk + '/platform-tools/adb')
    await mkdir(file(sdk + '/platform-tools'), { recursive: true })
    await writeFile(
      path,
      `#!/bin/sh
cd "$(dirname "$0")/../.."
case "$1" in
 version) echo 'Android Debug Bridge version 1.0.${protocol}'; echo 'Version 37.0.1' ;;
 devices)
   echo '${sdk}' >> scans
   if [ -e down ]; then echo '模拟连接中断' >&2; exit 1; fi
   echo '${sdk} offline transport_id:1' ;;
 *) exit 1 ;;
esac
`,
      { mode: 0o755 }
    )
    return path
  }
  const first = await install('first', 41)
  const second = await install('second', 41)
  const old = await install('old', 40)
  if (legacy) await writeFile(file('adb-path.txt'), old)
  const executablePath = process.env.HITOOLS_EXECUTABLE
  app = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + dir],
    env: {
      ...process.env,
      ANDROID_HOME: file('first'),
      ANDROID_SDK_ROOT: file('second'),
      ADB_SERVER_SOCKET: 'tcp:127.0.0.1:' + server.address().port
    }
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(7000)
  await page.getByRole('navigation').waitFor()
  const run = (...args) => page.evaluate((args) => window.desktop.adb.run('', ...args), args)
  return {
    page,
    run,
    first,
    second,
    old,
    file,
    requests,
    setVersion: (v) => {
      serverVersion = v
    }
  }
}

test('test and save block incompatible clients before the candidate can contact the shared server', async (t) => {
  const { run, old, file, requests, setVersion } = await setup(t, true)
  await run('saveAdb', 'auto', old)
  const saved = await readFile(file('adb-source.json'), 'utf8')
  await assert.rejects(run('testAdb', 'custom', old), /协议.*40.*41/)
  await assert.rejects(run('saveAdb', 'custom', old), /协议.*40.*41/)
  assert.equal(await readFile(file('adb-source.json'), 'utf8'), saved)
  assert.equal((await run('devices')).devices[0].serial, 'first')
  assert.equal(await readFile(file('scans'), 'utf8'), 'first\n')
  setVersion(40)
  await assert.rejects(run('devices'), /协议.*41.*40/)
  assert.equal((await run('testAdb', 'custom', old)).count, 1)
  assert.ok(requests.length >= 6)
  assert.deepEqual([...new Set(requests)], ['000chost:version'])
})

test('saved incompatible client cannot restart a server on the first scan', async (t) => {
  const { run, file } = await setup(t, true)
  await assert.rejects(run('devices'), /协议.*40.*41/)
  await assert.rejects(readFile(file('scans')), { code: 'ENOENT' })
})

for (const change of ['removed', 'no execute permission', 'invalid replacement']) {
  test('auto reselects a working SDK when cached adb is ' + change, async (t) => {
    const { run, first, second } = await setup(t)
    assert.equal((await run('devices')).path, first)
    if (change === 'removed') await rm(first)
    else if (change === 'no execute permission') await chmod(first, 0o600)
    else await writeFile(first, '#!/bin/sh\necho broken\n')
    const data = await run('devices')
    assert.equal(data.path, second)
    assert.equal(data.devices[0].serial, 'second')
  })
}
test('custom mode stays selected after executable removal', async (t) => {
  const { run, old, setVersion } = await setup(t, true)
  setVersion(40)
  assert.equal((await run('devices')).path, old)
  await rm(old)
  await assert.rejects(run('devices'), /找不到/)
  assert.equal((await run('adbSource')).mode, 'custom')
})

test('active test status follows polling failures and recovery while the dialog stays open', async (t) => {
  const { page, file, run, first } = await setup(t)
  await page.getByRole('navigation').getByRole('button', { name: 'ADB 管理', exact: true }).click()
  await page.getByTitle('ADB 设置').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText(/发现 1 台设备/).waitFor()
  const check = dialog.getByRole('button', { name: '测试连接' })
  await check.click()
  await dialog.getByRole('button', { name: '测试连接', disabled: false }).waitFor()
  await writeFile(file('down'), '')
  await page.locator('.adb-empty h2').filter({ hasText: '模拟连接中断' }).waitFor()
  assert.match(await dialog.innerText(), /模拟连接中断/)
  await check.click()
  await dialog.getByRole('button', { name: '测试连接', disabled: false }).waitFor()
  await rm(file('down'))
  await dialog.getByText(/发现 1 台设备/).waitFor()
  assert.equal((await run('devices')).path, first)
})
