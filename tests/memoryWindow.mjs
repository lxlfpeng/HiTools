// Production build, isolated profile, synthetic files. Measure the live heap after GC, not RSS.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

const dir = await mkdtemp(join(tmpdir(), 'hitools-memory-'))
const sample = (length) =>
  JSON.stringify({
    rows: Array.from({ length }, (_, id) => ({
      id,
      name: 'product_' + String(id).padStart(6, '0'),
      active: id % 3 > 0,
      price: 555.45,
      note: '测试数据-abc-0123456789'
    })),
    tail: 'needle_Bench'
  })
let app
try {
  const file = join(dir, 'sample.json')
  await writeFile(file, sample(51000))
  await writeFile(
    join(dir, 'session.json'),
    JSON.stringify({
      selected: 0,
      tabs: Array.from({ length: 3 }, (_, i) => ({
        name: 'restored' + i,
        created: Date.now(),
        text: sample(5000)
      }))
    })
  )
  app = await electron.launch({ args: ['.', '--user-data-dir=' + dir] })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(12000)
  const cdp = await page.context().newCDPSession(page)
  async function heap(label) {
    await page.waitForTimeout(450)
    for (let i = 0; i < 2; i++) {
      await cdp.send('HeapProfiler.collectGarbage')
      await page.waitForTimeout(60)
    }
    const mb = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576
    console.log(label, mb.toFixed(2), 'MiB')
    return mb
  }
  const go = (name) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  const json = 'JSON 格式化'
  const close = () => page.locator('.json-workspace [title="关闭标签"]').first().click()
  const ready = () =>
    page
      .locator('.json-document:visible .node-tree')
      .getByText(/needle_Bench/)
      .waitFor()
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, file)
  await go(json)
  for (let i = 0; i < 3; i++) {
    await ready()
    await close()
  }
  const baseline = await heap('closed restored tabs')
  assert.ok(baseline < 16, 'restored documents retained')
  for (let i = 0; i < 4; i++) {
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.send('document:command', 'open')
    )
    await ready()
    if (i === 0) {
      const loaded = await heap('loaded')
      const search = page.locator('.json-document:visible .node-search input')
      await search.fill('needle_Bench')
      await page.locator('.node-search > span').filter({ hasText: '1/1' }).waitFor()
      await go('时间戳转换')
      await page.waitForFunction(
        () => !document.querySelector('.json-document .node-tree')?.textContent.includes('needle_Bench'),
        null,
        { timeout: 40000 }
      )
      assert.ok((await heap('idle preview')) < loaded - 20, 'inactive JSON tree retained')
      await go(json)
      await ready()
      assert.equal(await search.inputValue(), 'needle_Bench')
      await page.locator('.node-search > span').filter({ hasText: '1/1' }).waitFor()
    }
    await close()
    assert.ok((await heap('closed ' + (i + 1))) < baseline + 8, 'closed document retained')
  }
  assert.deepEqual(errors, [])
} finally {
  await app?.close()
  await rm(dir, { recursive: true, force: true })
}
