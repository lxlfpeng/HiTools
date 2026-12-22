import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const read = async (file) => (await readFile(file, 'utf8')).replaceAll('\r\n', '\n').trim()
test('APK runtime ZIP dependencies include their installed MIT notices in bundled resources', async () => {
  const notices = await read('build/apk-rules/zip-LICENSES.txt')
  const checked = new Set()
  async function verify(name) {
    if (checked.has(name)) return
    checked.add(name)
    const folder = join('node_modules', name)
    const pkg = JSON.parse(await read(join(folder, 'package.json')))
    assert.equal(pkg.license, 'MIT', name)
    assert.ok(notices.includes(name + '@' + pkg.version), name)
    assert.ok(notices.includes(await read(join(folder, 'LICENSE'))), name)
    for (const dependency of Object.keys(pkg.dependencies ?? {})) await verify(dependency)
  }
  for (const name of ['yauzl', 'yazl']) await verify(name)
})
