import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const profile = await mkdtemp(join(tmpdir(), 'hitools-rules-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const app = await electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
})
const page = await app.firstWindow()
const errors = []
page.setDefaultTimeout(6500)
page.on('pageerror', (e) => {
  console.error(e)
  errors.push(e)
})
try {
  await page.getByRole('navigation').getByRole('button', { name: 'APK 分析', exact: true }).click()
  await page.getByRole('button', { name: '规则管理' }).click()
  const d = page.getByRole('dialog', { name: '规则管理' })
  const button = (name) => d.getByRole('button', { name, exact: true })
  const section = (name) => d.locator('.rule-nav button').filter({ hasText: name }).click()
  await d.getByText('LibChecker', { exact: true }).waitFor()
  await page.screenshot({ path: 'release/apk-center.png', scale: 'css' })
  const search = d.getByRole('searchbox')
  await search.fill('libmarsxlog.so')
  await d.getByText('Mars', { exact: true }).waitFor()
  await section('加固检测')
  await search.fill('libjiagu_sdk_')
  await d.getByText('360加固', { exact: true }).waitFor()
  const path = join(profile, 'export.json')
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    dialog.showMessageBox = async () => ({ response: 0 })
  }, path)
  await button('导出').click()
  await d.getByText('已导出规则').waitFor()
  const data = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(data.kind, 'pack')
  await writeFile(path, JSON.stringify({ ...data, version: data.version - 86400 }))
  await button('导入').click()
  await d.getByText('导入成功').waitFor()
  await button('回退版本').click()
  await button('确定').click()
  await d.getByText('已回退到上个版本').waitFor()
  if (process.env.HITOOLS_APK_ONLINE) {
    await button('导入').click()
    await d.getByText('导入成功').waitFor()
    await button('检查更新').click()
    await d.getByRole('button', { name: /^更新至/ }).click({ timeout: 25000 })
    await d.getByText('已更新到最新版本').waitFor({ timeout: 45000 })
    const saved = JSON.parse(await readFile(join(profile, 'apk-rules/pack-state.json'), 'utf8'))
    assert.equal(saved.previous.version, data.version - 86400)
    assert.ok((saved.current?.version ?? data.version) >= data.version)
    console.log('APK online pack upgrade passed')
  }
  await section('安全特征')
  await search.fill('ro.kernel.qemu')
  await d.getByText('ro.kernel.qemu', { exact: true }).waitFor()
  await section('自定义规则')
  await button('新增规则').click()
  await d.getByLabel('匹配特征').fill('libexample.so')
  await d.getByLabel('SDK 名称').fill('自定义示例')
  await button('保存').click()
  await d.getByText('自定义示例', { exact: true }).waitFor()
  await d.getByTitle('编辑规则').click()
  await d.getByLabel('SDK 名称').fill('本地库')
  await button('保存').click()
  await d.getByText('本地库', { exact: true }).waitFor()
  await button('导出').click()
  await d.getByText('已导出规则').waitFor()
  await d.getByTitle('删除规则').click()
  await button('确定').click()
  await d.getByText('暂无规则').waitFor()
  await button('导入').click()
  await d.getByText('本地库', { exact: true }).waitFor()
  await button('关闭').click()
  assert.equal(
    JSON.parse(await readFile(join(profile, 'apk-rules/custom.json'), 'utf8')).rules[0].label,
    '本地库'
  )
  if (process.env.HITOOLS_APK_ONLINE) {
    for (const kind of ['sdk', 'pack', 'anti']) {
      const res = await page.evaluate((kind) => window.desktop.manageApkRules({ op: 'check', kind }), kind)
      console.log(kind, res)
      assert.ok(!res.error && res.message)
    }
  }
  assert.equal(errors.length, 0)
  console.log('APK rule center smoke tests passed')
} catch (e) {
  console.error(
    await page
      .locator('.apk-page')
      .innerText()
      .catch(() => '')
  )
  await page.screenshot({ path: 'release/apk-center-error.png', scale: 'css' })
  throw e
} finally {
  await app.close()
  await rm(profile, { recursive: true, force: true })
}
