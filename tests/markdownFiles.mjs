import { _electron as electron } from 'playwright-core'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'

const dir = await mkdtemp(join(tmpdir(), 'hitools-md-files-'))
let app, page
before(async () => {
  const executablePath = process.env.HITOOLS_EXECUTABLE
  app = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + dir]
  })
  page = await app.firstWindow()
  await page.locator('.shell').waitFor()
})
after(async () => {
  await app?.close()
  await rm(dir, { recursive: true, force: true })
})

async function note(text) {
  const root = await mkdtemp(join(dir, 'note-'))
  const file = join(root, 'original.md')
  const copy = join(root, 'copy')
  await mkdir(copy)
  await writeFile(file, text)
  await app.evaluate(
    ({ dialog }, [source, dest]) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: dest })
    },
    [file, join(copy, 'copy.md')]
  )
  const { id } = await page.evaluate(() => window.desktop.markdown.open())
  const save = (images = [], as = false) =>
    page.evaluate(
      ({ id, text, images, as }) =>
        window.desktop.markdown.save(
          id,
          'original.md',
          text,
          images.map(({ path, data }) => ({ path, data: new Uint8Array(data) })),
          as
        ),
      { id, text, images, as }
    )
  return { root, file, copy, save }
}
const path = () => 'assets/' + randomUUID() + '.png'

test('an external change prevents even the first pasted attachment from reaching disk', async () => {
  const a = path()
  const { root, file, save } = await note('![a](' + a + ')')
  await writeFile(file, 'external')
  await assert.rejects(save([{ path: a, data: [1] }]), /外部修改/)
  assert.equal(await readFile(file, 'utf8'), 'external')
  assert.ok(!(await readdir(root)).includes('assets'))
})

test('a failed batch rolls back only newly created files', async () => {
  const a = path(),
    b = path()
  const { root, save } = await note('![a](' + a + ') ![b](' + b + ')')
  await mkdir(join(root, 'assets'))
  await writeFile(join(root, b), 'existing')
  await assert.rejects(
    save([
      { path: a, data: [1] },
      { path: b, data: [2] }
    ])
  )
  assert.equal(await readFile(join(root, b), 'utf8'), 'existing')
  await assert.rejects(readFile(join(root, a)), { code: 'ENOENT' })
})

test('save as copies titled and referenced images but ignores examples and unused links', async () => {
  const a = path(),
    b = path(),
    c = path(),
    d = path()
  const text = [
    '![inline](' + a + ' "标题")',
    '![b][Ref]',
    '![shortcut]',
    '![collapsed][]',
    '',
    '[ref]: <' + b + '> "title"',
    '[shortcut]: ' + c,
    '[collapsed]: ' + d,
    '[unused]: ' + path(),
    '',
    '```md',
    '![example](' + path() + ')',
    '```'
  ].join('\n')
  const { root, copy, save } = await note(text)
  await mkdir(join(root, 'assets'))
  for (const name of [a, b, c, d]) await writeFile(join(root, name), name)
  await save([], true)
  for (const name of [a, b, c, d]) assert.equal(await readFile(join(copy, name), 'utf8'), name)
  assert.equal(await readFile(join(copy, 'copy.md'), 'utf8'), text)
})

test('save as resolves ./assets in inline and reference links only within the approved folder', async () => {
  const a = path(),
    b = path()
  const text = [
    '![inline](./' + a + ' "title")',
    '![ref][]',
    '',
    '[ref]: <./' + b + '>',
    '',
    '![outside](../' + path() + ')',
    '![other](./other/' + path() + ')'
  ].join('\r\n')
  const { root, copy, save } = await note(text)
  await mkdir(join(root, 'assets'))
  for (const name of [a, b]) await writeFile(join(root, name), name)
  await save([], true)
  for (const name of [a, b]) assert.equal(await readFile(join(copy, name), 'utf8'), name)
  assert.equal(await readFile(join(copy, 'copy.md'), 'utf8'), text)
})
