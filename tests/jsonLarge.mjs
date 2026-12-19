import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

// Same single-line UTF-8 document as the Swing comparison. Build the expected
// output independently of the application's formatter and virtualized DOM.
const fixture = {
  rows: Array.from({ length: 51000 }, (_, id) => ({
    id,
    name: 'product_' + String(id).padStart(6, '0'),
    active: id % 3 > 0,
    price: 555.45,
    note: '测试数据-abc-0123456789'
  })),
  tail: 'needle_Bench'
}
const text = JSON.stringify(fixture)
assert.equal(Buffer.byteLength(text), 5258922)
const session = JSON.stringify({ selected: 0, tabs: [{ created: 1641000000000, name: 'Bench', text }] })
const expected = JSON.stringify(fixture, null, 4)
const runner = fileURLToPath(new URL('./jsonLargeWindow.mjs', import.meta.url))

// Launch Electron directly. Playwright's Electron loader disables background
// throttling, which prevents this regression from being reproduced on macOS.
for (const mode of ['visible', 'hidden']) {
  const profile = await mkdtemp(join(tmpdir(), 'hitools-json-large-'))
  const file = join(profile, 'session.json')
  try {
    await writeFile(file, session)
    const result = spawnSync(electron, [runner, '--user-data-dir=' + profile, '--scenario=' + mode], {
      stdio: 'inherit',
      timeout: 35000,
      killSignal: 'SIGKILL',
      env: { ...process.env, ELECTRON_RENDERER_URL: '' }
    })
    if (result.error) throw result.error
    assert.equal(result.status, 0, mode + ' window failed')
    const saved = JSON.parse(await readFile(file, 'utf8'))
    assert.ok(saved.tabs[0].text === expected, mode + ' session differs from the complete formatted JSON')
    console.log('PASS', mode, '5 MiB, full output verified')
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
}
