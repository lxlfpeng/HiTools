import assert from 'node:assert/strict'

export async function checkFolding(page) {
  const active = page.locator('.json-document:visible')
  const editor = active.locator('.cm-content')
  const numbers = active.locator('.cm-lineNumbers .cm-gutterElement:visible')
  const arrows = active.locator('.cm-foldGutter .cm-gutterElement:visible')
  const visibleLines = () => numbers.evaluateAll((els) => els.map((e) => Number(e.textContent)))
  const sample = JSON.stringify({
    ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['field' + i, i])),
    values: [
      {
        name: 'json-editor',
        enabled: true,
        hotkeys: ['Ctrl+N', 'Ctrl+O', 'Ctrl+F'],
        limits: { maxFileSize: 10485760, supportBOM: true }
      },
      ...Array.from({ length: 38 }, (_, i) => 'value' + i)
    ],
    other: [1, 2, 3],
    meta: { tags: [1, 2, 3, 4], extra: { note: 'test', deprecated: false } }
  })
  await page.getByTitle('新建 JSON 标签 (Ctrl+N)').click()
  try {
    await editor.click()
    await page.keyboard.insertText(sample)
    await page.getByRole('button', { name: '格式化', exact: true }).click()
    await active.getByRole('treeitem', { name: 'values', exact: true }).waitFor()
    const row = async (n) => {
      const box = await numbers.filter({ hasText: new RegExp('^' + n + '$') }).boundingBox()
      return [box.x + box.width + 7, box.y + box.height / 2]
    }
    const gesture = async (n, dx, dy, yOffset = 0, xOffset = 0) => {
      const [center, y] = await row(n)
      const x = center + xOffset
      await page.mouse.move(x, y + yOffset)
      await page.mouse.down()
      await page.mouse.move(x + dx, y + dy + yOffset)
      await page.mouse.up()
    }
    await page.mouse.move(1, 1)
    const first = arrows.first()
    assert.equal(await first.innerText(), '')
    const arrow = first.locator('[aria-expanded]')
    assert.equal(await arrow.getAttribute('aria-expanded'), 'true')
    assert.equal((await first.boundingBox()).width, 15)
    const waitForOpacity = (opacity) =>
      page.waitForFunction(
        (value) =>
          getComputedStyle(
            document.querySelector('.json-document:not([hidden]) .cm-foldGutter [aria-expanded=true]')
          ).opacity === value,
        opacity
      )
    await waitForOpacity('0')
    await page.mouse.move(...(await row(12)))
    await waitForOpacity('1')
    // The press and release both land inside line 16's arrow. Verify the
    // rendered JSON and the next visible line after each single gesture.
    const hotkeys = editor.locator('.cm-line').nth(15)
    for (const [dx, dy] of [
      [6, 0],
      [0, 6],
      [0, 0]
    ]) {
      await gesture(16, dx, dy, -dy / 2, -dx / 2)
      assert.equal(await hotkeys.innerText(), '            "hotkeys": […],')
      assert.deepEqual((await visibleLines()).slice(14, 17), [15, 16, 21])
      await gesture(16, -dx, -dy, dy / 2, dx / 2)
      assert.deepEqual((await visibleLines()).slice(14, 17), [15, 16, 17])
      assert.equal(await editor.locator('.cm-line').nth(16).innerText(), '                "Ctrl+N",')
    }
    // A slight sideways drift can end outside the 15px gutter on either edge.
    for (const direction of [1, -1]) {
      await gesture(12, 3 * direction, 0, 0, 6 * direction)
      assert.equal((await visibleLines())[12], 65, 'edge press should fold exactly once')
      await gesture(12, 3 * direction, 0, 0, 6 * direction)
      assert.equal((await visibleLines())[12], 13, 'edge press should unfold exactly once')
    }
    await gesture(12, 1, 0)
    assert.deepEqual((await visibleLines()).slice(10, 14), [11, 12, 65, 66])
    const folded = editor.locator('.cm-line').nth(11)
    assert.equal(await folded.innerText(), '    "values": […],')
    // After 52 hidden lines, the first press on extra must target line 77.
    // Both ends of this diagonal motion are inside the same chevron.
    await gesture(77, -4, 4, -3, 4)
    assert.deepEqual((await visibleLines()).slice(-4), [76, 77, 81, 82], 'first press should fold extra')
    await gesture(77, 4, -4, 3, -4)
    assert.deepEqual(
      (await visibleLines()).slice(-6),
      [77, 78, 79, 80, 81, 82],
      'first press should unfold extra'
    )
    await page.mouse.move(1, 1)
    await waitForOpacity('0')
    const collapsed = active.locator('.cm-foldGutter [aria-expanded=false]:visible').first()
    assert.equal(await collapsed.evaluate((el) => getComputedStyle(el).opacity), '1')
    await folded.locator('.cm-foldPlaceholder').click()
    assert.equal((await visibleLines())[12], 13)
    await gesture(12, 1, 0)
    // Adjacent gutter buttons can overlap by a pixel. Start above the
    // next hit area and release just beyond the captured button's bottom.
    const bounds = await collapsed.boundingBox()
    const bottom = bounds.y + bounds.height
    const start = bottom - 1.5
    assert.ok(
      await collapsed.evaluate((el, y) => {
        const { left, width } = el.getBoundingClientRect()
        return document.elementFromPoint(left + width / 2, y) === el
      }, start)
    )
    for (const [dx, dy, yOffset] of [
      [0, 15, 0],
      [0, bottom + 0.1 - start, start - (await row(12))[1]],
      [20, 0, 0]
    ]) {
      await gesture(12, dx, dy, yOffset)
      assert.deepEqual(
        (await visibleLines()).slice(10, 14),
        [11, 12, 65, 66],
        `drag outside: ${dx}, ${dy}, ${yOffset}`
      )
    }
    await gesture(65, 1, 0)
    assert.deepEqual((await visibleLines()).slice(10, 14), [11, 12, 65, 70])
    await page.mouse.click(...(await row(1)))
    assert.deepEqual(await visibleLines(), [1])
    assert.equal(await editor.locator('.cm-line').first().innerText(), '{…}')
    await page.mouse.click(...(await row(1)))
    assert.deepEqual((await visibleLines()).slice(10, 14), [11, 12, 65, 70])
    await page.mouse.move(...(await row(12)))
    const tooltip = active.getByRole('tooltip')
    await tooltip.waitFor()
    assert.match(await tooltip.innerText(), /value0/)
    assert.ok(await tooltip.locator('.syntax-string').count())
    await page.mouse.move(1, 1)
    await tooltip.waitFor({ state: 'hidden' })
    await page.mouse.click(...(await row(12)), { button: 'right' })
    assert.deepEqual((await visibleLines()).slice(10, 14), [11, 12, 65, 70])
    await page.keyboard.press('Escape')
    const search = active.getByLabel('搜索内容')
    await search.fill('value23')
    await active.locator('.json-match').waitFor()
    assert.ok((await visibleLines()).includes(49))
    await search.press('Escape')
    await page.getByRole('button', { name: '压缩', exact: true }).click()
    await page.waitForFunction(() =>
      document.querySelector('.json-document:not([hidden]) .cm-content').innerText.includes('"field0":0')
    )
    assert.equal(await editor.innerText(), sample)
  } finally {
    await page.getByRole('tab').last().getByTitle('关闭标签').click()
  }
}
