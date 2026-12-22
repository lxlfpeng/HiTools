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
  const auto = d.getByLabel('自动检查更新')
  assert.equal(await auto.inputValue(), 'off')
  await auto.selectOption('startup')
  await d.getByText('已保存检查频率').waitFor()
  assert.equal(JSON.parse(await readFile(join(profile, 'apk-rules/checks.json'), 'utf8')).interval, 'startup')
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
    await auto.selectOption('daily')
    await d.getByTitle('有新版本').first().waitFor({ timeout: 30000 })
    const state = JSON.parse(await readFile(join(profile, 'apk-rules/pack-state.json'), 'utf8'))
    assert.equal(state.current.version, data.version - 86400)
    console.log('Scheduled check offered an upgrade without installing it')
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
  for (const [type, pattern, label] of [
    ['10', 'assets/demo', '自定义加固'],
    ['22', 'ExampleMarker', '调试特征']
  ]) {
    await button('新增规则').click()
    await d.getByLabel('规则类型', { exact: true }).selectOption(type)
    await d.getByLabel('匹配特征').fill(pattern)
    await d.getByLabel('规则名称').fill(label)
    await button('保存').click()
    await d.getByText(label, { exact: true }).waitFor()
  }
  await button('关闭').click()
  assert.equal(
    JSON.parse(await readFile(join(profile, 'apk-rules/custom.json'), 'utf8')).rules[0].label,
    '本地库'
  )
  // A damaged custom file must never replace the user's backup with an empty export.
  const localPath = join(profile, 'apk-rules/custom.json')
  const validCustom = await readFile(localPath, 'utf8')
  const backup = await readFile(path, 'utf8')
  await writeFile(localPath, '{')
  const invalidExport = await page.evaluate(() =>
    window.desktop.manageApkRules({ op: 'export', kind: 'custom' })
  )
  assert.equal(await readFile(path, 'utf8'), backup)
  assert.match(invalidExport.error, /自定义规则/)
  await writeFile(localPath, validCustom)
  if (process.env.HITOOLS_APK_SAMPLE) {
    await page.locator('.apk-page input[type=file]').setInputFiles(process.env.HITOOLS_APK_SAMPLE)
    const exportBtn = page.getByRole('button', { name: '导出报告', exact: true })
    await exportBtn.waitFor({ timeout: 12000 })
    await page.screenshot({ path: 'release/apk-third.png', scale: 'css' })
    for (const ext of ['html', 'md', 'json']) {
      await app.evaluate(
        ({ dialog }, file) => {
          dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
        },
        path + '.' + ext
      )
      await exportBtn.click()
      await page
        .getByRole('dialog')
        .getByRole('button', { name: new RegExp(ext === 'md' ? 'Markdown' : ext.toUpperCase()) })
        .click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      const saved = await readFile(path + '.' + ext, 'utf8')
      if (ext === 'json') assert.ok(JSON.parse(saved).packageName)
      else assert.match(saved, /APK 分析报告/)
    }
    console.log('Report exports passed')
  }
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
