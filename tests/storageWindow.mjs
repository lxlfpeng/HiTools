import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'

const dir = await mkdtemp(join(tmpdir(), 'hitools-storage-ui-'))
const profile = join(dir, 'profile')
const downloads = join(dir, 'Downloads')
let app
try {
  const errors = []
  const launch = async () => {
    app = await electron.launch({ args: ['.', '--user-data-dir=' + profile] })
    const page = await app.firstWindow()
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(6500)
    await app.evaluate(({ app, shell, BrowserWindow }, path) => {
      app.setPath('downloads', path)
      shell.openPath = async (file) => {
        globalThis.opened = file
        return ''
      }
      BrowserWindow.getAllWindows()[0].setSize(900, 610)
    }, downloads)
    await page.getByTitle('设置', { exact: true }).waitFor()
    return page
  }
  let page = await launch()
  const files = [
    'note.md',
    'assets/image.png',
    'Downloads/HiTools-abcdef/HiTools-v2.dmg',
    'report.json',
    'recording.mp4',
    'profile/performance/example.jsonl',
    'profile/apk-rules/custom.json',
    'profile/.hitools-apk-random/keep.apk',
    'profile/Cache/keep.md',
    'profile/Code Cache/keep.txt',
    'profile/IndexedDB/user.txt',
    'profile/compression-cache/current',
    'profile/session.json',
    'profile/capture-history.json'
  ]
  for (const name of files) {
    const path = join(dir, name)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, 'keep:' + name)
  }
  await page.evaluate(async () => {
    localStorage.setItem('keep', 'draft')
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('hitools-app-statistics', 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore('packages')
        req.result.createObjectStore('unrelated')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const tx = db.transaction(['packages', 'unrelated'], 'readwrite')
    tx.objectStore('unrelated').put('keep', 'file')
    for (const [pkg, written] of [
      ['old', Date.now() - 31 * 86400000],
      ['recent', Date.now()],
      ['legacy', undefined]
    ]) {
      tx.objectStore('packages').put({ info: { packageName: pkg }, written }, ['device', pkg])
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = reject
    })
    db.close()
  })
  const open = async () => {
    await page.getByTitle('设置', { exact: true }).click()
    await page.getByRole('button', { name: '存储管理' }).click()
    await page.getByRole('button', { name: '刷新', exact: true }).waitFor()
  }
  const stats = () => page.locator('.storage-row').filter({ hasText: '应用统计缓存' })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const setting = () => page.getByLabel('自动清理应用统计缓存', { exact: true })
  await open()
  assert.match(await stats().innerText(), /3 条/)
  assert.equal(await setting().inputValue(), '0')
  const view = page.getByRole('dialog', { name: '存储管理' })
  if (process.env.HITOOLS_SHOTS)
    await view.screenshot({ path: join(process.env.HITOOLS_SHOTS, 'storage.png') })
  assert.equal(await view.evaluate((el) => el.scrollWidth > el.clientWidth), false)
  await button('打开下载目录').click()
  assert.equal(await app.evaluate(() => globalThis.opened), downloads)
  await button('清理缓存').click()
  await button('取消').click()
  await button('刷新').click()
  await button('刷新').waitFor()
  assert.match(await stats().innerText(), /3 条/)
  await setting().selectOption('200')
  await button('取消').click()
  assert.equal(await setting().inputValue(), '0')
  await setting().selectOption('100')
  await button('应用').click()
  await page.getByText('已应用自动清理设置').waitFor()
  assert.match(await stats().innerText(), /2 条/)
  await button('清理网页与代码缓存').click()
  await button('确认清理').click()
  await page.getByText('已清理网页与代码缓存').waitFor()
  assert.match(await stats().innerText(), /2 条/)
  await button('清理缓存').click()
  await button('确认清理').click()
  await page.getByText(/已清理应用统计缓存/).waitFor()
  assert.match(await stats().innerText(), /0 条/)
  assert.ok(await button('清理应用统计缓存').isDisabled())
  assert.deepEqual(
    await page.evaluate(async () => {
      const req = indexedDB.open('hitools-app-statistics')
      const db = await new Promise((resolve) => {
        req.onsuccess = () => resolve(req.result)
      })
      const read = db.transaction('unrelated').objectStore('unrelated').get('file')
      const value = await new Promise((resolve) => {
        read.onsuccess = () => resolve(read.result)
      })
      db.close()
      return [localStorage.getItem('keep'), value]
    }),
    ['draft', 'keep']
  )
  for (const name of files) assert.equal(await readFile(join(dir, name), 'utf8'), 'keep:' + name)
  const link = join(profile, 'Cache', 'outside')
  await symlink(downloads, link, 'junction')
  await assert.rejects(
    page.evaluate(() => window.desktop.storage.clearRuntime()),
    /跳过清理/
  )
  await button('刷新').click()
  await page.getByText(/已停用该项清理/).waitFor()
  assert.ok(await button('清理网页与代码缓存').isDisabled())
  await rm(link)
  await page.evaluate(async () => {
    const req = indexedDB.open('hitools-app-statistics')
    const db = await new Promise((resolve) => {
      req.onsuccess = () => resolve(req.result)
    })
    const tx = db.transaction('packages', 'readwrite')
    for (const [pkg, written] of [
      ['expired', 1],
      ['new', Date.now()]
    ])
      tx.objectStore('packages').put({ info: { packageName: pkg }, written }, ['device', pkg])
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = reject
    })
    db.close()
  })
  await button('管理哈希历史').click()
  await page.locator('.hashes').getByText('清空记录', { exact: true }).waitFor()
  await open()
  await button('管理性能录制历史').click()
  await page.getByRole('dialog', { name: '性能历史记录' }).waitFor()
  await app.close()
  await rm(join(profile, 'session.json'), { force: true })
  page = await launch()
  await open()
  assert.equal(await setting().inputValue(), '100')
  assert.match(await stats().innerText(), /1 条/)
  await button('清理应用统计缓存').click()
  await button('确认清理').click()
  await page.getByText('已清理应用统计缓存').waitFor()
  assert.match(await stats().innerText(), /0 条/)
  await setting().selectOption('0')
  await page.getByText('已关闭自动清理').waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS storage actions, retention, restart, linked directories and protected files')
} finally {
  await app?.close()
  await rm(dir, { recursive: true, force: true })
}
