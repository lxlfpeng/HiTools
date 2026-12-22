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

test('same file, path + basename and ABI duplicates cannot corroborate a packer', () => {
  const { parserProfile: s, result } = inspector(base)
  s.onEntry('base.apk', 'assets/libjiagu.so')
  s.onEntry('split.apk', 'lib/arm64-v8a/libjiagu.so')
  s.onEntry('split.apk', 'lib/x86/libjiagu.so')
  const groups = () => matchRules(info, base, result).packGroups
  assert.equal(groups()?.[0]?.confidence, '疑似')
  assert.equal(groups()[0].evidence.length, 1)
  assert.equal(groups()[0].evidence[0].paths.length, 3)
  s.onEntry('base.apk', 'assets/.appkey')
  assert.equal(groups()[0].confidence, '较高')
  assert.equal(groups()[0].evidence.length, 2)
})
test('container names never count as high-confidence protection and framework pairs are required', () => {
  const { parserProfile: s, result } = inspector(base)
  s.onEntry('', 'config.fr.apk')
  s.onEntry('', 'config.arm.apk')
  assert.equal(
    matchRules(info, base, result).packGroups?.find((g) => g.label === 'XAPK内嵌')?.confidence,
    '打包格式'
  )
  assert.deepEqual(matchRules({ ...info, nativeLibraries: [lib('libapp.so')] }, base).frameworks, [])
  assert.deepEqual(
    matchRules({ ...info, nativeLibraries: [lib('libapp.so'), lib('libflutter.so')] }, base).frameworks,
    ['Flutter']
  )
})
test('user pack and safety rules remain attributable, bounded and separate from SDK rules', async (t) => {
  const profile = await temp(t)
  const store = ruleStore({ bundled, profile, custom: () => localCustomRules(profile) })
  const rules = [
    { type: 10, name: 'assets/marker', label: '本地方案' },
    { type: 13, name: 'AppMarker', label: '本地方案' },
    { type: 22, name: 'MyProbe', label: '调试检测' }
  ]
  const first = await store.center()
  await store.saveCustom(rules, first.customId)
  const snapshot = await store.snapshot()
  const { parserProfile: s, result } = inspector(snapshot)
  s.onEntry('', 'assets/marker.bak')
  s.onEntry('', 'assets/marker')
  s.onDex('', 'classes.dex', new TextEncoder().encode('AppMarker MyProbe'))
  s.onDex('', 'classes2.dex', new TextEncoder().encode('AppMarker MyProbe'))
  const [group] = matchRules(info, snapshot, result).packGroups
  assert.equal(group.source, '自定义')
  assert.equal(group.evidence.length, 2)
  assert.equal(group.evidence.find((x) => x.patterns.includes('AppMarker')).paths.length, 2)
  assert.deepEqual(
    result.antiHits.map((x) => [x.category, x.source]),
    [
      ['debug', '自定义'],
      ['debug', '自定义']
    ]
  )
  await assert.rejects(
    store.saveCustom(
      Array.from({ length: 100 }, (_, i) => ({ type: 20, name: 'a'.repeat(400) + i, label: 'test' })),
      (await store.center()).customId
    ),
    /DEX/
  )
})
test('exports preserve analysis evidence and warnings, and escape untrusted file content', async () => {
  const api = await import('../src/renderer/src/features/apk/export.ts')
  assert.equal(typeof api.renderReport, 'function')
  const { parserProfile: s, result } = inspector(base)
  s.onEntry('', 'assets/jiagu_data.bin')
  s.onDex('', 'classes.dex', new TextEncoder().encode('isVpnUsed'))
  const report = matchRules(
    {
      ...info,
      appName: '<script>alert(1)</script>',
      packageName: 'example.app',
      buildFeatures: { kotlinDetected: true },
      signatures: { schemes: ['V2'], certificates: [] }
    },
    { ...base, warnings: ['使用内置规则'] },
    result
  )
  const file = { name: 'sample.apk', size: 2048 }
  const json = JSON.parse(api.renderReport('json', report, file))
  assert.equal(json.packageName, 'example.app')
  assert.equal(json.packGroups[0].label, 'apktoolplus')
  assert.equal(json.file.size, 2048)
  assert.equal(json.sdks[0].icon, undefined)
  for (const kind of ['md', 'html']) {
    const out = api.renderReport(kind, report, file)
    assert.doesNotMatch(out, /<script>/)
    for (const term of [
      'example.app',
      '使用内置规则',
      'isVpnUsed',
      'apktoolplus',
      'libmarsxlog.so',
      'sample.apk',
      'V2',
      'android.permission.INTERNET'
    ])
      assert.ok(out.includes(term), term)
  }
})
test('background checks are opt-in and obey the configured cadence across launches', async () => {
  const api = await import('../src/main/apkRules.ts')
  assert.equal(typeof api.checkDue, 'function')
  const now = 1000000000
  assert.equal(api.checkDue('off', 0, true, now), false)
  assert.equal(api.checkDue('startup', now, true, now), true)
  assert.equal(api.checkDue('startup', 0, false, now), false)
  assert.equal(api.checkDue('daily', now - 80000000, true, now), false)
  assert.equal(api.checkDue('daily', now - 86400000, false, now), true)
  assert.equal(api.checkDue('weekly', now - 86400000, true, now), false)
  assert.equal(api.checkDue('weekly', now - 604800000, false, now), true)
})

test('confidence is order-independent and repeated regexes do not corroborate themselves', () => {
  const hits = [
    ['lib/a.so', 'alpha'],
    ['lib/a.so', 'beta'],
    ['lib/b.so', 'alpha'],
    ['lib/c.so', 'beta']
  ].map(([path, pattern]) => ({ source: '自定义', kind: 'other', pattern, path, label: 'sample' }))
  const classify = (packHits) =>
    matchRules(info, base, { packHits, antiHits: [], dexCount: 0, partial: false }).packGroups[0].confidence
  assert.equal(classify(hits), '较高')
  assert.equal(classify(hits.slice().reverse()), '较高')
  assert.equal(classify([hits[0], hits[2]]), '疑似')
})
test('combined DEX rules fit in the worker even with full-size upstream packages', async () => {
  const { parseCustom } = await import('../src/main/apkRules.ts')
  const rules = Array.from({ length: 40 }, (_, i) => ({
    type: 20,
    name: 'x'.repeat(450) + i,
    label: 'marker'
  }))
  assert.throws(() => parseCustom(JSON.stringify({ schema: 1, rules })), /DEX/)
})

async function archiveOf(rows) {
  const { ZipFile } = await import('yazl')
  const { buffer } = await import('node:stream/consumers')
  const zip = new ZipFile()
  for (const [name, value] of Object.entries(rows)) zip.addBuffer(value, name, { compress: false })
  zip.end()
  return buffer(zip.outputStream)
}

test('a container reads base resources and ELF once and respects the actual shared extraction budget', async () => {
  const { readAndroidPackageInfo } = await import('../vendor/libchecker/apk.js')
  const manifest = Buffer.from(await readFile('tests/fixtures/adb-manifest.b64', 'utf8'), 'base64')
  const resources = Buffer.alloc(96)
  const inner = await archiveOf({
    'AndroidManifest.xml': manifest,
    'resources.arsc': resources,
    'lib/x86/libdemo.so': Buffer.alloc(32)
  })
  const outer = await archiveOf({ 'base.apk': inner })
  const stages = []
  const maxExtractedBytes = inner.length + manifest.length + resources.length
  const result = await readAndroidPackageInfo(outer, { parserProfile: { stages }, maxExtractedBytes })
  assert.equal(result.packageName, 'dev.a')
  assert.equal(result.nativeLibraries.length, 1)
  assert.equal(stages.filter((x) => x.stage === 'extract-native-library-elf').length, 1)
  await assert.rejects(readAndroidPackageInfo(outer, { maxExtractedBytes: maxExtractedBytes - 1 }), /budget/)
})

test('SDK rule imports reject malformed detail fields and dictionaries before switching versions', () => {
  const { rules } = JSON.parse(base.catalog)
  const catalog = { rules: [rules[0]], details: {}, icons: {} }
  for (const invalid of [
    { details: [] },
    { icons: [] },
    { details: { id: { uuid: 'xx', locales: { en: { source: 123 } } } } },
    { details: { id: { uuid: 'xx', locales: { en: 42 } } } },
    { rules: [{ ...rules[0], detailKey: {} }] }
  ]) {
    assert.throws(
      () => decodePack('sdk', encodePack('sdk', base.versions.sdk, { ...catalog, ...invalid })),
      /规则/
    )
  }
})

test('APK group details use English as fallback for missing fields in a Chinese translation', () => {
  const catalog = JSON.parse(base.catalog)
  const d = catalog.details['0::libmarsxlog.so']
  d.locales = {
    'zh-Hans': { label: 'Mars' },
    en: { label: 'Mars', team: 'Team', description: 'English description' }
  }
  const result = matchRules(info, { ...base, catalog: JSON.stringify(catalog) })
  const sdk = result.sdks.find((s) => s.name === 'Mars')
  assert.equal(sdk.team, 'Team')
  assert.equal(sdk.description, 'English description')
})

test('compiled inspection rules keep hits and partial flags isolated per application', async () => {
  const api = await import('../src/renderer/src/features/apk/inspect.ts')
  assert.equal(typeof api.compileInspector, 'function')
  const create = api.compileInspector(base)
  const a = create()
  a.parserProfile.onEntry('', 'assets/jiagu_data.bin')
  a.parserProfile.onDex('', 'classes.dex', new TextEncoder().encode('ro.kernel.qemu'))
  a.parserProfile.onSkippedSplit()
  const b = create()
  assert.deepEqual(b.result, { dexCount: 0, packHits: [], antiHits: [], partial: false })
  b.parserProfile.onEntry('', 'assets/jiagu_data.bin')
  assert.equal(b.result.packHits.length, 1)
  assert.equal(a.result.partial, true)
  assert.ok(a.result.antiHits.length)
})
