import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { app } from 'electron'

const scenario = app.commandLine.getSwitchValue('scenario')
assert.ok(['visible', 'hidden'].includes(scenario) && app.commandLine.getSwitchValue('user-data-dir'))

async function run(win) {
  const contents = win.webContents
  const evaluate = (fn) => contents.executeJavaScript('(' + fn.toString() + ')()')
  // Poll from the main process, where neither animation frames nor throttled
  // renderer timers are needed. The parent enforces 35 seconds for the whole run.
  async function until(label, predicate) {
    console.log(scenario, 'waiting for', label)
    while (!(await evaluate(predicate))) await sleep(25)
    console.log(
      scenario,
      label,
      Math.round(performance.now()),
      'ms',
      await evaluate(() => document.visibilityState)
    )
  }

  await until('navigation', () => document.querySelector('nav button') !== null)
  await evaluate(() =>
    [...document.querySelectorAll('nav button')].find((b) => b.textContent.includes('JSON 格式化')).click()
  )
  await until('preview', () =>
    document.querySelector('.node-tree [role=treeitem]:last-child')?.textContent.includes('needle_Bench')
  )
  await until('visible preview', () => !document.hidden)
  if (scenario === 'hidden') {
    win.hide()
    await until('hidden window', () => document.hidden)
  }
  await evaluate(() =>
    [...document.querySelectorAll('.json-document button')].find((b) => b.textContent === '格式化').click()
  )
  await until(
    'formatted document',
    () =>
      !document.querySelector('.parse-progress') &&
      document.querySelector('.cm-line')?.textContent === '{' &&
      document.querySelectorAll('.cm-line')[1]?.textContent.trim() === '"rows": ['
  )

  await evaluate(() => {
    const input = document.querySelector('.node-search input')
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'needle_Bench')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await until(
    'search and linked selection',
    () =>
      document.querySelector('.node-search > span')?.textContent === '1/1' &&
      document.querySelector('.node-tree [aria-selected=true]')?.textContent === 'tail : "needle_Bench"' &&
      document.querySelector('.node-table tbody td')?.textContent === 'tail' &&
      document.querySelector('.node-table tbody td:last-child')?.textContent.includes('needle_Bench')
  )
  if (scenario === 'hidden') {
    assert.equal(await evaluate(() => document.hidden), true)
    win.show()
  }
  // The virtual editor may not lay out the last line until the window returns.
  await until('visible match', () => {
    const mark = document.querySelector('.cm-content .json-match')
    if (document.hidden || mark?.textContent !== 'needle_Bench') return false
    const rect = mark.getBoundingClientRect()
    const viewport = document.querySelector('.cm-scroller').getBoundingClientRect()
    return (
      rect.height > 0 &&
      rect.bottom > viewport.top &&
      rect.top < viewport.bottom &&
      rect.width > 0 &&
      rect.right > viewport.left &&
      rect.left < viewport.right
    )
  })
  const closed = once(win, 'closed')
  win.close()
  await closed
}

app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', () => {
    run(win).then(
      () => app.exit(0),
      (error) => {
        console.error(error)
        app.exit(1)
      }
    )
  })
})
await import('../out/main/index.js')
