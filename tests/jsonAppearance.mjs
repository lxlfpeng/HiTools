import assert from 'node:assert/strict'

// Inspect the text actually rendered by CodeMirror, including unwrapped separators.
export async function checkJsonAppearance(page) {
  const snapshot = await page.locator('.json-document:visible').evaluate((doc) => {
    const style = (selector) => getComputedStyle(doc.querySelector(selector))
    const nodes = document.createTreeWalker(doc.querySelector('.cm-content'), NodeFilter.SHOW_TEXT)
    const ink = {}
    while (nodes.nextNode()) {
      const token = nodes.currentNode.textContent.trim()
      if (!token) continue
      const { color, fontWeight } = getComputedStyle(nodes.currentNode.parentElement)
      ink[token] = [color, fontWeight]
    }
    return {
      dark: doc.closest('.shell').dataset.theme === 'dark',
      ink,
      backgrounds: ['.json-code', '.node-tree', '.node-table'].map((s) => style(s).backgroundColor),
      preview: ['.node-tree', '.node-table'].map((s) => style(s).fontFamily),
      lineHeight: style('.cm-line').lineHeight,
      keyWidth: doc.querySelector('.syntax-key').getBoundingClientRect().width
    }
  })
  const { dark, ink } = snapshot
  const separator = dark ? 'rgb(169, 183, 198)' : 'rgb(0, 0, 0)'
  const bracket = dark ? 'rgb(232, 226, 183)' : 'rgb(0, 0, 0)'
  for (const mark of ':,') assert.deepEqual(ink[mark], [separator, '400'], mark)
  for (const mark of '{}[]') assert.deepEqual(ink[mark], [bracket, '400'], mark)
  assert.deepEqual(ink['"name"'], [dark ? 'rgb(174, 159, 191)' : 'rgb(129, 12, 168)', '700'])
  assert.deepEqual(ink['"HiTools"'], dark ? ['rgb(236, 118, 0)', '400'] : ['rgb(0, 128, 0)', '700'])
  assert.deepEqual(ink['10'], [dark ? 'rgb(255, 205, 34)' : 'rgb(0, 0, 255)', '400'])
  for (const literal of ['true', 'null'])
    assert.deepEqual(ink[literal], [dark ? 'rgb(147, 199, 99)' : 'rgb(0, 0, 128)', '700'])
  assert.deepEqual(
    snapshot.backgrounds,
    dark ? ['rgb(41, 49, 52)', 'rgb(70, 73, 75)', 'rgb(70, 73, 75)'] : Array(3).fill('rgb(255, 255, 255)')
  )
  assert.equal(snapshot.lineHeight, '15px')
  if (process.platform === 'darwin') {
    assert.ok(Math.abs(snapshot.keyWidth - 6 * 7) < 0.1, 'Swing Menlo uses a 7px cell')
    for (const family of snapshot.preview) assert.match(family, /^"Helvetica Neue"/)
  }
}
