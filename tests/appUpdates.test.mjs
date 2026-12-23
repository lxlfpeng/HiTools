import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, stat, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settings } from '../src/shared/settings.ts'
import { latestUpdate, downloadUpdate, verifyInstaller, autoCheckDue } from '../src/main/appUpdates.ts'

const sha = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const names = ['macOS-arm64.dmg', 'macOS-x64.dmg', 'Windows-x64.exe', 'Linux-x64.AppImage']
const release = {
  tag_name: 'v2.10.0',
  draft: false,
  prerelease: false,
  body: '修复文件传输',
  assets: [
    ...names.map((suffix) => ({
      name: 'HiTools-v2.10.0-' + suffix,
      size: 3,
      digest: 'sha256:' + sha,
      browser_download_url: 'https://example.org/evil'
    })),
    { name: 'SHA256SUMS.txt', size: 389 }
  ]
}
const latest = 'https://api.github.com/repos/lxlfpeng/HiTools/releases/latest'
const base = 'https://github.com/lxlfpeng/HiTools/releases/download/v2.10.0/'
const name = 'HiTools-v2.10.0-macOS-arm64.dmg'

test('upgrades enable daily checks by default and respect opt-out and previous attempts', () => {
  assert.equal(settings({}).autoCheckUpdates, true)
  assert.equal(settings({ autoCheckUpdates: false }).autoCheckUpdates, false)
  const now = 1730000000000
  assert.equal(autoCheckDue(false, 0, now), false)
  assert.equal(autoCheckDue(true, now - 86399999, now), false)
  assert.equal(autoCheckDue(true, now - 86400000, now), true)
  assert.equal(autoCheckDue(true, now + 1, now), true)
})

test('check compares stable versions numerically and picks only the matching release asset', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) =>
    url === latest ? Response.json(release) : new Response(null, { status: 404 })
  )
  for (const [os, cpu, suffix] of [
    ['darwin', 'arm64', names[0]],
    ['darwin', 'x64', names[1]],
    ['win32', 'x64', names[2]],
    ['linux', 'x64', names[3]]
  ]) {
    const update = await latestUpdate('2.9.1', os, cpu)
    assert.equal(update.name, 'HiTools-v2.10.0-' + suffix)
    assert.equal(update.notes, '修复文件传输')
    assert.equal(update.size, 3)
  }
  for (const current of ['2.10.0', '2.10.1', '3.0.0'])
    assert.equal(await latestUpdate(current, 'darwin', 'arm64'), null)
  await assert.rejects(latestUpdate('2.1.0', 'linux', 'arm64'), /平台/)
})

test('refuse previews, invalid tags, ambiguous or incomplete releases and rate limits', async (t) => {
  let value
  t.mock.method(globalThis, 'fetch', async () => Response.json(value, { status: value.status ?? 200 }))
  for (const patch of [
    { draft: true },
    { prerelease: true },
    { tag_name: 'v2.10.0-beta' },
    { tag_name: '../../v2.10.0' },
    { assets: release.assets.slice(0, -1) },
    { assets: [...release.assets, release.assets[0]] },
    { status: 403 }
  ]) {
    value = { ...release, ...patch }
    await assert.rejects(latestUpdate('2.1.0', 'darwin', 'arm64'))
  }
})

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hitools-updates-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const responses = new Map([
    [latest, () => Response.json(release)],
    [base + 'SHA256SUMS.txt', () => new Response(sha + '  ' + name + '\n')],
    [base + name, () => new Response('abc')]
  ])
  t.mock.method(
    globalThis,
    'fetch',
    async (url) => responses.get(url)?.() ?? new Response(null, { status: 404 })
  )
  const update = await latestUpdate('2.9.0', 'darwin', 'arm64')
  return { dir, update, responses }
}

test('download uses fixed GitHub paths, verifies bytes, and detects replacement before opening', async (t) => {
  const { dir, update } = await setup(t)
  const progress = []
  const file = await downloadUpdate(update, dir, new AbortController().signal, (done) => progress.push(done))
  assert.equal(await readFile(file.path, 'utf8'), 'abc')
  assert.equal(progress.at(-1), 3)
  await verifyInstaller(file)
  await writeFile(file.path, 'abd')
  await assert.rejects(verifyInstaller(file), /校验/)
})

test('corrupt, truncated, oversized and cancelled downloads leave no partial installer', async (t) => {
  const { dir, update, responses } = await setup(t)
  for (const bytes of ['abd', 'a', 'abcd', 'abc']) {
    responses.set(base + name, () => new Response(bytes))
    const controller = new AbortController()
    await assert.rejects(
      downloadUpdate(update, dir, controller.signal, () => {
        if (bytes === 'abc') controller.abort()
      })
    )
    assert.deepEqual(await readdir(dir), [])
  }
})

test('reject missing, conflicting and duplicate checksums even when file bytes are correct', async (t) => {
  const { dir, update, responses } = await setup(t)
  for (const text of [
    sha + '  ' + name + '.other',
    '0'.repeat(64) + '  ' + name,
    (sha + '  ' + name + '\n').repeat(2)
  ]) {
    responses.set(base + 'SHA256SUMS.txt', () => new Response(text))
    await assert.rejects(
      downloadUpdate(update, dir, new AbortController().signal, () => {}),
      /校验/
    )
    assert.deepEqual(await readdir(dir), [])
  }
})

test(
  'AppImage is executable only for its owner after a verified download',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { dir, responses } = await setup(t)
    const update = await latestUpdate('2.9.0', 'linux', 'x64')
    responses.set(base + 'SHA256SUMS.txt', () => new Response(sha + '  ' + update.name))
    responses.set(base + update.name, () => new Response('abc'))
    const file = await downloadUpdate(update, dir, new AbortController().signal, () => {})
    assert.equal((await stat(file.path)).mode & 0o777, 0o700)
  }
)

test('download rejects redirects outside the GitHub release hosts', async (t) => {
  const { dir, responses, update } = await setup(t)
  responses.set(base + name, () => Response.redirect('https://example.org/evil'))
  responses.set('https://example.org/evil', () => new Response('abc'))
  await assert.rejects(
    downloadUpdate(update, dir, new AbortController().signal, () => {}),
    /地址/
  )
  assert.deepEqual(await readdir(dir), [])
})

test('API rate limit falls back to the official latest tag and checks the matching asset size without downloading it', async (t) => {
  const page = 'https://github.com/lxlfpeng/HiTools/releases'
  const notes = 'https://raw.githubusercontent.com/lxlfpeng/HiTools/v2.10.0/docs/releases/v2.10.0.md'
  let redirect = page + '/tag/v2.10.0'
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === latest) return new Response(null, { status: 403 })
    if (url === page + '/latest') return Response.redirect(redirect)
    if (url === base + name && options.method === 'HEAD')
      return Response.redirect('https://release-assets.githubusercontent.com/asset')
    if (url === 'https://release-assets.githubusercontent.com/asset' && options.method === 'HEAD')
      return new Response(null, { headers: { 'content-length': '987654' } })
    if (url === notes) return new Response('修复投屏问题')
    return new Response(null, { status: 404 })
  })
  const result = await latestUpdate('2.9.0', 'darwin', 'arm64')
  assert.equal(result.version, '2.10.0')
  assert.equal(result.size, 987654)
  assert.equal(result.notes, '修复投屏问题')
  assert.equal(await latestUpdate('2.10.0', 'darwin', 'arm64'), null)
  redirect = 'https://example.org/tag/v2.10.0'
  await assert.rejects(latestUpdate('2.9.0', 'darwin', 'arm64'))
})
