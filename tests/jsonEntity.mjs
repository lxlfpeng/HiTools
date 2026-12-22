import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

const profile = await mkdtemp(join(tmpdir(), 'hitools-entity-'))
const executablePath = process.env.HITOOLS_EXECUTABLE
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + profile]
let app
try {
  app = await electron.launch({ executablePath, args, timeout: 15000 })
  const p = await app.firstWindow({ timeout: 10000 })
  p.setDefaultTimeout(4500)
  const errors = []
  p.on('pageerror', (error) => errors.push(error.message))
  const side = (name) => p.getByRole('navigation').getByRole('button', { name, exact: true })
  const entity = side('JSON 转实体')
  await side('JSON 格式化').click()
  const editor = p.locator('.json-document:visible .cm-content')
  await editor.click()
  const draft = '{"draft":42}'
  await p.keyboard.insertText(draft)
  await entity.click()
  assert.equal(await entity.getAttribute('aria-current'), 'page')
  assert.equal(await p.getByRole('dialog').count(), 0)
  const page = p.getByRole('region', { name: 'JSON 转实体' })
  await page.getByText('功能待开发', { exact: true }).waitFor()
  assert.equal(await page.locator('input,textarea,button').count(), 0)
  for (const dark of [true, false]) {
    const toggle = p.getByTitle(dark ? '切换到深色' : '切换到浅色')
    if (await toggle.isVisible()) await toggle.click()
    const metrics = await page.evaluate((el) => {
      const heading = el.querySelector('h1')
      const title = heading.getBoundingClientRect()
      const status = el.querySelector('p')
      const text = status.getBoundingClientRect()
      const container = el.getBoundingClientRect()
      return {
        titleSize: getComputedStyle(heading).fontSize,
        statusSize: getComputedStyle(status).fontSize,
        statusColor: getComputedStyle(status).color,
        titleColor: getComputedStyle(heading).color,
        iconWidth: heading.querySelector('svg').getBoundingClientRect().width,
        gap: text.top - title.bottom,
        centered:
          Math.abs(title.top + text.bottom - container.top - container.bottom) < 2 &&
          Math.abs(title.left + title.right - container.left - container.right) < 2
      }
    })
    assert.deepEqual(metrics, {
      titleSize: '18px',
      statusSize: '13px',
      statusColor: dark ? 'rgb(166, 166, 166)' : 'rgb(128, 128, 128)',
      titleColor: dark ? 'rgb(221, 221, 221)' : 'rgb(0, 0, 0)',
      iconWidth: 18,
      gap: 10,
      centered: true
    })
  }
  await p.getByTitle('后退').click()
  assert.equal(await editor.innerText(), draft)
  await p.getByTitle('前进').click()
  assert.equal(await entity.getAttribute('aria-current'), 'page')
  await side('工具总览').click()
  for (const keyword of ['实体类', 'Java', 'Kotlin', 'Swift', 'TypeScript']) {
    await p.getByLabel('搜索工具').fill(keyword)
    assert.ok(await entity.isVisible(), keyword)
  }
  const card = p.locator('.entry').filter({ hasText: 'JSON 转实体' })
  assert.ok(
    await p
      .locator('section')
      .filter({ has: card })
      .getByRole('heading', { name: /待开发/ })
      .isVisible()
  )
  await card.click()
  await page.waitFor()
  await side('最近使用').click()
  assert.equal(await card.count(), 0)
  await side('工具总览').click()
  await p.getByLabel('搜索工具').fill('Kotlin')
  await p.getByLabel('搜索工具').press('Enter')
  await page.waitFor()
  assert.equal(await entity.getAttribute('aria-current'), 'page')
  for (const name of ['正则表达式', '加解密']) {
    await side('工具总览').click()
    await p.getByLabel('搜索工具').fill('')
    assert.ok(await p.getByRole('heading', { name: /^待开发\s*\d+$/ }).isVisible())
    await side(name).click()
    await p.getByRole('region', { name, exact: true }).getByText('功能待开发', { exact: true }).waitFor()
    assert.equal(await p.getByRole('dialog').count(), 0)
  }
  assert.deepEqual(errors, [])
  console.log('PASS JSON entity navigation, search and draft isolation')
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
