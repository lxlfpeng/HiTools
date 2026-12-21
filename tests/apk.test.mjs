import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadApkRules, localCustomRules, ruleStore, bundledPack } from '../src/main/apkRules.ts'
import { analyze, matchRules } from '../src/renderer/src/features/apk/analyze.ts'

import { decodePack, encodePack, parseAntiSource, parsePackSource } from '../src/main/apkSources.ts'
import { inspector } from '../src/renderer/src/features/apk/inspect.ts'
import { portablePack } from '../src/main/apkUpdates.ts'

const bundled = 'build/apk-rules'
const base = await loadApkRules({ bundled })
const lib = (name, abi = 'arm64-v8a') => ({ name, abi, path: 'lib/' + abi + '/' + name })
const info = {
  nativeLibraries: [lib('libmarsxlog.so'), lib('libmarsxlog.so', 'x86_64'), lib('libexample.so')],
  components: {
    activities: [{ type: 'activity', name: 'com.tencent.tauth.AuthActivity', actions: [] }],
    services: [{ type: 'service', name: 'sample.Sync', actions: ['sample.DO'] }],
    receivers: [],
    providers: []
  },
  permissions: ['android.permission.INTERNET', 'android.permission.INTERNET']
}
async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'apk-rules-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('APK matches real native/component rules, keeps unknowns and merges ABI evidence', () => {
  assert.equal(JSON.parse(base.catalog).rules.length, base.count)
  const result = matchRules(info, base)
  assert.equal(result.sdks.length, 2)
  assert.equal(result.libraries[2].sdkName, undefined)
  assert.equal(result.components[0].sdkName, '腾讯开放平台')
  assert.deepEqual(result.abis, ['arm64-v8a', 'x86_64'])
  assert.equal(result.permissions.length, 1)
  const mars = result.sdks.find((s) => s.name === 'Mars')
  assert.equal(mars.evidence.length, 2)
  assert.match(mars.evidence[1], /x86_64/)
  assert.equal(mars.team, 'Tencent')
  assert.equal(mars.source, 'LibChecker')
})

test('local custom rules are exact fallbacks and are isolated between jobs', async (t) => {
  const profile = await temp(t)
  const sources = { bundled, custom: () => localCustomRules(profile) }
  const first = await loadApkRules(sources)
  await mkdir(join(profile, 'apk-rules'))
  const custom = join(profile, 'apk-rules', 'custom.json')
  await writeFile(
    custom,
    JSON.stringify({
      schema: 1,
      rules: [
        { type: 0, name: 'libmarsxlog.so', label: 'override' },
        { type: 0, name: 'libexample.so', label: '内部 SDK' },
        { type: 9, name: 'sample.DO', label: '内部 SDK' }
      ]
    })
  )
  const second = matchRules(info, await loadApkRules(sources))
  assert.equal(second.libraries[0].sdkName, 'Mars')
  assert.equal(second.libraries[2].sdkName, '内部 SDK')
  const local = second.sdks.find((s) => s.source === '自定义')
  assert.equal(local.evidence.length, 2)
  assert.match(local.evidence[1], /sample\.DO/)
  assert.equal(matchRules(info, first).sdks.length, 2)
  await writeFile(custom, '{"schema":1,"rules":[{"type":12}]}')
  const invalid = await loadApkRules(sources)
  assert.equal(invalid.warnings.length, 1)
  assert.deepEqual(invalid.custom, [])
  assert.equal(matchRules(info, invalid).sdks.length, 2)
})

test('installed packs switch independently, persist and fall back on integrity failure', async (t) => {
  const profile = await temp(t)
  const store = ruleStore({ bundled, profile })
  const { current } = await store.read('sdk')
  await assert.rejects(store.change('sdk', 'rollback'), /没有可回退/)
  await store.change('sdk', { ...current, version: base.dataVersion + 1 })
  const active = await ruleStore({ bundled, profile }).snapshot()
  assert.equal(active.dataVersion, base.dataVersion + 1)
  assert.deepEqual(active.versions.pack, base.versions.pack)
  await assert.rejects(store.change('sdk', { ...current, content: '{}' }), /校验/)
  await store.change('sdk', 'rollback')
  assert.equal((await store.snapshot()).dataVersion, base.dataVersion)
  await store.change('sdk', 'rollback')
  assert.equal((await store.snapshot()).dataVersion, base.dataVersion + 1)
  await store.change('sdk', 'reset')
  assert.equal((await store.read('sdk')).state.current, null)
  await writeFile(join(profile, 'apk-rules/sdk-state.json'), '{')
  const fallback = await store.snapshot()
  assert.equal(fallback.dataVersion, base.dataVersion)
  assert.equal(fallback.warnings.length, 1)
  await writeFile(join(profile, 'manifest.json'), await readFile(join(bundled, 'manifest.json')))
  await writeFile(join(profile, 'catalog.json'), '{}')
  await assert.rejects(bundledPack(profile, 'sdk'), /损坏/)
})

test('custom changes reject stale writes and duplicates, survive rule updates and rollback', async (t) => {
  const profile = await temp(t)
  const store = ruleStore({ bundled, profile, custom: () => localCustomRules(profile) })
  const first = await store.center()
  const row = { type: 0, name: 'libexample.so', label: '本地库' }
  await assert.rejects(store.saveCustom([row, row], first.customId), /重复/)
  await store.saveCustom([row], first.customId)
  await assert.rejects(store.saveCustom([], first.customId), /变更/)
  const { current } = await store.read('anti')
  await store.change('anti', { ...current, version: current.version + 1 })
  await store.change('anti', 'rollback')
  assert.deepEqual((await store.snapshot()).custom, [row])
})

test('untrusted or incompatible data is rejected before installation', async () => {
  assert.throws(() => parseAntiSource('var RootFilePatterns = []DetectionPattern{'))
  assert.throws(() => parsePackSource('var PackRules = map[string]PackRule{ run() }'))
  const pack = await bundledPack(bundled, 'pack')
  assert.throws(() => decodePack('anti', pack), /校验/)
  assert.throws(() => decodePack('pack', { ...pack, version: Number.MAX_SAFE_INTEGER }), /版本/)
  const invalid = { ...base.pack[0], soregex: ['(.*)+'] }
  assert.throws(() => decodePack('pack', encodePack('pack', pack, [invalid])), /正则/)
  await assert.rejects(
    portablePack(Buffer.from('bad'), { ...pack, artifact: { size: 3, sha256: '0'.repeat(64) } }),
    /校验/
  )
})

test('ApkCheckPack file and DEX evidence covers splits and four categories', () => {
  const { parserProfile: scan, result } = inspector(base)
  scan.onEntry('', 'lib/arm64-v8a/libjiagu_sdk_example.so')
  scan.onEntry('', 'assets/jiagu_data.bin')
  scan.onEntry('', 'assets/jiagu_data.bin')
  const bytes = new TextEncoder().encode(
    'ro.kernel.qemu /proc/self/status isVpnUsed /system/xbin/su AppGuard$VersionInformation isVpnUsed'
  )
  scan.onDex('split.apk', 'classes2.dex', bytes)
  assert.ok(result.packHits.some((r) => r.kind === 'soregex' && r.label === '360加固'))
  assert.equal(result.packHits.filter((r) => r.pattern === 'assets/jiagu_data.bin').length, 1)
  assert.ok(result.packHits.some((r) => r.kind === 'jclass' && r.path === 'split.apk / classes2.dex'))
  assert.deepEqual(
    new Set(result.antiHits.map((r) => r.category)),
    new Set(['root', 'debug', 'proxy', 'emulator'])
  )
  assert.equal(result.antiHits.filter((r) => r.pattern === 'isVpnUsed').length, 1)
  scan.onDex('', 'classes.dex', bytes)
  assert.equal(result.dexCount, 2)
  assert.equal(result.antiHits.filter((r) => r.pattern === 'isVpnUsed').length, 2)
  assert.equal(result.partial, false)
  scan.onSkippedSplit()
  assert.equal(result.partial, true)
})

test('byte matcher preserves suffixes, overlapping and non-ASCII markers', () => {
  const anti = ['aba', 'ba', 'bab', '中文'].map((pattern) => ({
    pattern,
    category: 'root',
    description: 'sample'
  }))
  const { parserProfile, result } = inspector({ pack: [], anti })
  parserProfile.onDex('', 'classes.dex', new TextEncoder().encode('ababa中文'))
  assert.deepEqual(
    result.antiHits.map((r) => r.pattern),
    anti.map((r) => r.pattern)
  )
})

test('APK parsing rejects an invalid ZIP instead of presenting an empty report', async () => {
  await assert.rejects(analyze(new Uint8Array([1, 2, 3]), base))
})
