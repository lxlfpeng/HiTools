// Check unpacked electron-builder resources, including cross-builds from a different OS.
// Pass Contents/Resources on macOS and resources on Windows or Linux.
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { listPackage } from '@electron/asar'
import { loadApkRules } from '../src/main/apkRules.ts'

const folders = process.argv.slice(2)
if (!folders.length) throw Error('请传入一个或多个打包后的资源目录')
for (const root of folders) {
  async function check(source, target = source) {
    const installed = await readFile(join(root, target))
    assert.ok(installed.length > 0 && installed.equals(await readFile(source)), target)
  }
  await check('build/apps.dex')
  await check('scripts/android/LICENSE')
  for (const name of await readdir('build/apk-rules')) {
    await check(join('build/apk-rules', name), join('apk-rules', name))
  }
  const rules = await loadApkRules({ bundled: join(root, 'apk-rules') })
  assert.deepEqual(rules.warnings, [])
  const sdk = JSON.parse(rules.catalog).rules.length
  assert.ok(sdk && rules.pack.length && rules.anti.length)
  const files = listPackage(join(root, 'app.asar')).map((name) =>
    name.replaceAll('\\', '/').replace(/^\//, '')
  )
  for (const name of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html'])
    assert.ok(files.includes(name), name)
  for (const worker of ['apk', 'scan'])
    assert.ok(
      files.some(
        (name) => name.startsWith('out/renderer/assets/' + worker + '.worker-') && name.endsWith('.js')
      ),
      worker
    )
  console.log(root, { sdk, pack: rules.pack.length, anti: rules.anti.length })
}
