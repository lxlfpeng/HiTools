import test from 'node:test'
import assert from 'node:assert/strict'
import { loadApkRules } from '../src/main/apkRules.ts'
import { emptyInspection } from '../src/renderer/src/features/apk/inspect.ts'
import { createMatcher } from '../src/renderer/src/features/apk/analyze.ts'
import {
  aggregate,
  summarize,
  features,
  pickApps,
  renderStats,
  fingerprints,
  reuse
} from '../src/renderer/src/features/stats/model.ts'

const rules = await loadApkRules({ bundled: 'build/apk-rules' })
const matcher = createMatcher(rules)
const info = {
  packageName: 'dev.a',
  appName: 'First',
  versionName: '1',
  icon: { dataUri: 'test-icon' },
  signatures: { certificates: ['test-cert'] },
  nativeLibraries: ['libmarsxlog.so', 'libunknown.so'].flatMap((name) =>
    ['arm64-v8a', 'x86'].map((abi) => ({ name, abi, path: 'lib/' + abi + '/' + name }))
  ),
  components: {
    activities: [],
    services: [{ type: 'service', name: 'dev.Sync', actions: ['dev.DO'] }],
    receivers: [],
    providers: []
  },
  permissions: ['android.permission.INTERNET', 'android.permission.INTERNET']
}
const inspection = {
  ...emptyInspection(),
  partial: true,
  antiHits: [{ category: 'debug' }, { category: 'debug' }]
}
const first = { id: 'dev.a', system: false, data: summarize(matcher(info, inspection)) }
const second = {
  id: 'dev.b',
  system: true,
  data: summarize(matcher({ ...info, packageName: 'dev.b', nativeLibraries: [] }))
}
const failed = { id: 'dev.c', system: true, error: 'bad file' }
const rows = [first, second, failed]
test('usage counts installed packages once across splits, excludes errors and keeps reverse links', () => {
  const stats = aggregate([...rows, first])
  assert.equal(stats.total, 2)
  assert.equal(stats.partial, 1)
  assert.deepEqual(
    stats.sdk.map((r) => [r.name, r.apps.map((a) => a.id), r.percent]),
    [['Mars', ['dev.a'], 50]]
  )
  assert.deepEqual(
    stats.permission[0].apps.map((a) => a.id),
    ['dev.a', 'dev.b']
  )
  assert.deepEqual(
    stats.native.map((g) => g.name),
    ['libmarsxlog.so', 'libunknown.so']
  )
  assert.deepEqual(
    stats.unknown.map((g) => g.name),
    ['libunknown.so']
  )
  assert.deepEqual(
    stats.security.map((g) => g.name),
    ['反调试']
  )
  assert.equal(aggregate([failed]).sdk.length, 0)
})
test('SDK changes rematch original components and libraries without keeping binaries, certificates or icons', () => {
  const saved = features(info)
  assert.doesNotMatch(JSON.stringify(saved), /test-icon|test-cert/)
  const changed = createMatcher({
    ...rules,
    custom: [
      { type: 9, name: 'dev.DO', label: 'My SDK' },
      { type: 0, name: 'libunknown.so', label: 'My SDK' }
    ]
  })
  const next = summarize(changed(saved))
  assert.deepEqual(next.sdk.sort(), ['Mars', 'My SDK'])
  assert.deepEqual(next.unknown, [])
  assert.deepEqual(summarize(matcher(saved)).sdk, ['Mars'])
})
test('reuse requires matching package revision and inspection rules, SDK changes only require rematching', async () => {
  const old = await fingerprints(rules)
  const record = { ...old, revision: 'a', data: second.data, info }
  assert.equal(reuse(record, 'a', old), 'hit')
  assert.equal(reuse(record, 'b', old), 'read')
  assert.equal(reuse(record, '', old), 'read')
  assert.equal(
    reuse(record, 'a', await fingerprints({ ...rules, custom: [{ type: 0, name: 'x', label: 'New' }] })),
    'match'
  )
  assert.equal(
    reuse(record, 'a', await fingerprints({ ...rules, custom: [{ type: 21, name: 'x', label: 'New' }] })),
    'read'
  )
  assert.equal(reuse(record, 'a', await fingerprints({ ...rules, pack: [] })), 'read')
})
test('scope selection ignores removed IDs and does not multiply duplicate package rows', () => {
  assert.deepEqual(
    pickApps([...rows, first], 'all', []).map((a) => a.id),
    ['dev.a', 'dev.b', 'dev.c']
  )
  assert.deepEqual(
    pickApps(rows, 'system', []).map((a) => a.id),
    ['dev.b', 'dev.c']
  )
  assert.deepEqual(
    pickApps(rows, 'user', []).map((a) => a.id),
    ['dev.a']
  )
  assert.deepEqual(
    pickApps(rows, 'manual', ['dev.b', 'gone']).map((a) => a.id),
    ['dev.b']
  )
})
test('JSON preserves errors and SDK membership, CSV escapes quotes and neutralizes spreadsheet formulas', () => {
  const list = [{ ...first, icon: 'inventory-icon', label: '=danger,"test"' }, second, failed]
  const json = JSON.parse(renderStats('json', list))
  assert.equal(json.groups.sdk[0].apps[0], 'dev.a')
  assert.equal(json.apps[2].error, 'bad file')
  assert.doesNotMatch(JSON.stringify(json), /inventory-icon/)
  const csv = renderStats('csv', list)
  assert.match(csv, /"Mars"/)
  assert.match(csv, /"'=danger,""test"""/)
  assert.match(csv, /bad file/)
  assert.doesNotMatch(csv, /inventory-icon/)
})

test('SDK identity unifies FCM actions with service rules without losing evidence or merging Firebase Analytics', () => {
  const fcm = { type: 'service', name: 'com.google.firebase.messaging.FirebaseMessagingService', actions: [] }
  const action = {
    type: 'service',
    name: 'dev.Notifications',
    actions: ['com.google.firebase.MESSAGING_EVENT']
  }
  const make = (services) =>
    matcher({ ...info, nativeLibraries: [], components: { ...info.components, services } })
  const both = make([action, fcm])
  assert.equal(both.sdks.length, 1)
  assert.equal(both.sdks[0].name, 'Firebase Cloud Messaging')
  assert.equal(both.sdks[0].evidence.length, 2)
  assert.deepEqual(
    both.components.map((c) => c.sdkName),
    ['Firebase Cloud Messaging', 'Firebase Cloud Messaging']
  )
  const list = [[fcm], [action], [action, fcm]].map((services, i) => ({
    id: 'dev.' + i,
    system: false,
    data: summarize(make(services))
  }))
  const stats = aggregate(list)
  assert.equal(stats.sdk.length, 1)
  assert.equal(stats.sdk[0].apps.length, 3)
  assert.equal(stats.sdk[0].percent, 100)
  assert.ok(stats.sdk[0].aliases.includes('FCM'))
  assert.equal(stats.sdk[0].category, '推送')
})
test('one UUID with different native rule labels uses a stable name across applications', () => {
  const list = ['libumeng-spy.so', 'libucrash.so'].map((name, i) => ({
    id: 'pkg' + i,
    system: false,
    data: summarize(matcher({ ...info, nativeLibraries: [{ name, path: 'lib/x86/' + name, abi: 'x86' }] }))
  }))
  const stats = aggregate(list)
  assert.equal(stats.sdk.length, 1)
  assert.equal(stats.sdk[0].apps.length, 2)
  assert.ok(stats.sdk[0].aliases.includes('移动统计分析'))
  assert.equal(stats.sdk[0].name, 'U-APM SDK')
})
test('category membership uses a union of applications, separates custom names, and survives export', () => {
  const match = createMatcher({ ...rules, custom: [{ type: 0, name: 'libunknown.so', label: 'FCM' }] })
  const make = (names) =>
    summarize(
      match({
        ...info,
        nativeLibraries: names.map((name) => ({ name, path: 'lib/x86/' + name, abi: 'x86' }))
      })
    )
  const list = [
    { id: 'a', data: make(['libmmkv.so', 'libsqlite.so', 'libunknown.so']) },
    { id: 'b', data: make(['libmmkv.so']) },
    second,
    failed
  ]
  const json = JSON.parse(renderStats('json', list))
  const storage = json.categories.find((c) => c.name === '数据存储')
  assert.deepEqual(storage.apps, ['a', 'b'])
  assert.equal(storage.percent, 66.7)
  assert.equal(storage.sdks.length, 2)
  assert.equal(json.groups.sdk.find((g) => g.name === 'FCM').category, '自定义')
  assert.match(renderStats('csv', list), /数据存储/)
})
test('SDK taxonomy classifies major categories without treating every Google library as Android infrastructure', async () => {
  const { sdkCategory } = await import('../src/renderer/src/features/apk/sdkIdentity.ts')
  for (const [name, wanted] of Object.entries({
    'Jetpack Room': 'Android 基础库',
    'File Provider': 'Android 基础库',
    'Google AdMob': '广告',
    'AppGallery Connect': '商业服务',
    'Google Play Billing': '支付',
    极光推送: '推送',
    '支付宝 SDK': '支付',
    'Firebase Analytics': '统计分析',
    '高德地图 SDK': '地图与定位',
    'Google Sign-In': '登录与认证',
    'Mystery SDK': '其他'
  }))
    assert.equal(sdkCategory(name), wanted)
})
test('quick scan matches binary manifest and ABI paths without DEX, rejects a mismatched package', async () => {
  const { readFile } = await import('node:fs/promises')
  const { quickInfo } = await import('../src/renderer/src/features/stats/quick.ts')
  const manifest = (await readFile('tests/fixtures/adb-manifest.b64', 'utf8')).trim()
  const row = { id: 'dev.a', manifest, libraries: ['lib/arm64-v8a/libmarsxlog.so', 'lib/x86/libmarsxlog.so'] }
  const quick = summarize(matcher(quickInfo(row)))
  assert.deepEqual(quick.sdk, ['Mars'])
  assert.deepEqual(quick.native, ['libmarsxlog.so'])
  assert.throws(() => quickInfo({ ...row, id: 'dev.b' }), /不符/)
  assert.throws(() => quickInfo({ ...row, manifest: 'AA==' }))
})
test('changing a DEX-only rule does not invalidate quick scan features, full and quick records never mix', async () => {
  const quick = await fingerprints(rules, 'quick')
  const changed = await fingerprints(
    { ...rules, pack: rules.pack.map((r) => ({ ...r, jclass: [] })), anti: [] },
    'quick'
  )
  assert.equal(reuse({ ...quick, revision: 'r', data: second.data, info }, 'r', changed), 'hit')
  assert.equal(reuse({ ...quick, revision: 'r' }, 'r', await fingerprints(rules, 'full')), 'read')
})

test('quick summaries retry incomplete split reads and exports identify skipped checks', async () => {
  const hash = await fingerprints(rules, 'quick')
  assert.equal(reuse({ ...hash, revision: 'r', data: { partial: true } }, 'r', hash), 'read')
  const json = JSON.parse(renderStats('json', rows, { mode: 'quick' }))
  assert.deepEqual(json.skipped, ['security'])
  assert.deepEqual(JSON.parse(renderStats('json', rows, { mode: 'full' })).skipped, [])
})
test('same display name alone never collapses unrelated custom and catalog SDKs', () => {
  const match = createMatcher({ ...rules, custom: [{ type: 0, name: 'libunknown.so', label: 'Mars' }] })
  const stats = aggregate([{ id: 'a', data: summarize(match(info)) }])
  assert.equal(stats.sdk.length, 2)
  assert.equal(new Set(stats.sdk.map((g) => g.id)).size, 2)
  assert.ok(stats.sdk.some((g) => g.category === '自定义'))
})

test('statistics resolve library icons from verified markers, not filenames or custom display names', async () => {
  const { groupIconName } = await import('../src/renderer/src/features/stats/model.ts')
  const make = (id, names) => ({
    id,
    data: summarize(
      matcher({
        ...info,
        nativeLibraries: names.map((name) => ({ name, path: 'lib/x86/' + name, abi: 'x86' }))
      })
    )
  })
  const app = make('app', [
    'libmmkv.so',
    'libAMapSDK_MAP_v8.so',
    'libapp.so',
    'libflutter.so',
    'libgifimage.so'
  ])
  assert.equal(app.data.iconNames.native.get('libmmkv.so'), 'ic_lib_tencent')
  assert.equal(app.data.iconNames.native.get('libAMapSDK_MAP_v8.so'), 'ic_lib_amap')
  assert.equal(app.data.iconNames.native.get('libapp.so'), 'ic_lib_flutter')
  assert.equal(app.data.iconNames.native.has('libgifimage.so'), false)
  const other = make('other', ['libapp.so'])
  assert.equal(other.data.iconNames.native.has('libapp.so'), false)
  const stats = aggregate([app, other])
  assert.equal(
    groupIconName(
      'native',
      stats.native.find((g) => g.id === 'libapp.so')
    ),
    undefined
  )
  assert.equal(
    groupIconName(
      'sdk',
      stats.sdk.find((g) => g.name === 'MMKV')
    ),
    'ic_lib_tencent'
  )
  const local = createMatcher({ ...rules, custom: [{ type: 0, name: 'libunknown.so', label: 'Mars' }] })
  const groups = aggregate([{ id: 'a', data: summarize(local(info)) }]).sdk
  assert.equal(
    groupIconName(
      'sdk',
      groups.find((g) => g.category === '自定义')
    ),
    undefined
  )
  assert.doesNotMatch(renderStats('json', [app]), /iconNames|ic_lib_|<svg/)
})

test('permission icons distinguish Android capabilities and keep custom permissions generic', async () => {
  const { permissionIcon } = await import('../src/renderer/src/features/stats/icons.ts')
  const { Camera, MapPin, Globe, Mic, KeyRound } = await import('lucide-react')
  assert.equal(permissionIcon('android.permission.CAMERA'), Camera)
  assert.equal(permissionIcon('android.permission.ACCESS_COARSE_LOCATION'), MapPin)
  assert.equal(permissionIcon('android.permission.INTERNET'), Globe)
  assert.equal(permissionIcon('android.permission.RECORD_AUDIO'), Mic)
  assert.equal(permissionIcon('dev.sample.permission.CAMERA'), KeyRound)
})

test('the active catalog supplies SVGs and monochrome flags, without carrying older icons forward', async () => {
  const { ruleIcons } = await import('../src/renderer/src/features/stats/icons.ts')
  const original = ruleIcons(rules.catalog)
  assert.equal(original.get('ic_lib_tencent').monochrome, true)
  assert.equal(original.get('ic_lib_flutter').monochrome, false)
  assert.ok(!original.has('ic_sdk_placeholder'))
  const svg = '<svg viewBox="0 0 32 32"></svg>'
  const updated = ruleIcons(
    JSON.stringify({ rules: [{ iconName: 'ic_lib_flutter' }], icons: { ic_lib_flutter: svg } })
  )
  assert.equal(
    updated.get('ic_lib_flutter').src,
    'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  )
  assert.ok(!updated.has('ic_lib_tencent'))
})

test('group explanations follow verified native and SDK matches, prefer Chinese and reject ambiguous ownership', async () => {
  const { explain } = await import('../src/renderer/src/features/stats/explain.ts')
  const { details } = JSON.parse(rules.catalog)
  const make = (id, names) => ({
    id,
    data: summarize(
      matcher({
        ...info,
        nativeLibraries: names.map((name) => ({ name, path: 'lib/x86/' + name, abi: 'x86' }))
      })
    )
  })
  const a = make('a', ['libmmkv.so', 'libapp.so', 'libflutter.so'])
  const b = make('b', ['libapp.so'])
  const stats = aggregate([a, b])
  for (const [kind, name] of [
    ['native', 'libmmkv.so'],
    ['sdk', 'MMKV']
  ]) {
    const group = stats[kind].find((g) => g.name === name)
    const result = explain(kind, group, details)
    assert.match(result.meta, /Tencent/)
    assert.match(result.text, /微信/)
    assert.equal(result.link, 'https://github.com/Tencent/MMKV')
    const en = {
      '0::libmmkv.so': { locales: { en: { description: 'English text', source: 'javascript:alert(1)' } } }
    }
    const fallback = explain(kind, group, en)
    assert.equal(fallback.text, 'English text')
    assert.equal(fallback.link, undefined)
  }
  assert.match(
    explain(
      'native',
      stats.native.find((g) => g.name === 'libapp.so'),
      details
    ).text,
    /归属/
  )
  assert.match(explain('unknown', stats.unknown[0], details).text, /未识别/)
  assert.doesNotMatch(renderStats('json', [a]), /references|detectionNotes|libmmkv.so.*Tencent/)
})

test('offline permission descriptions report distinct sensitivity, access modes and unknowns', async () => {
  const { permissionInfo } = await import('../src/renderer/src/features/stats/permissions.ts')
  const camera = permissionInfo('android.permission.CAMERA')
  assert.match(camera.name, /拍摄|相机/)
  assert.match(camera.description, /相机/)
  assert.equal(camera.risk, '高')
  assert.equal(permissionInfo('android.permission.INTERNET').risk, '低')
  assert.match(permissionInfo('android.permission.SYSTEM_ALERT_WINDOW').protection, /特殊/)
  assert.match(permissionInfo('android.permission.health.READ_STEPS').description, /步数/)
  assert.match(permissionInfo('android.permission.health.WRITE_WEIGHT').name, /写入体重/)
  assert.equal(permissionInfo('android.permission.health.READ_INVENTED').risk, '未知')
  assert.equal(permissionInfo('android.permission.ACCESS_ADSERVICES_AD_ID').risk, '中')
  assert.equal(permissionInfo('other.permission.CAMERA').risk, '未知')
  assert.equal(permissionInfo('android.permission.INVENTED').risk, '未知')
})

test('packing and security explanations cite the evidence actually observed', async () => {
  const { explain } = await import('../src/renderer/src/features/stats/explain.ts')
  const analysis = matcher(info, {
    ...emptyInspection(),
    packHits: [
      {
        label: '腾讯乐固（VMP）',
        kind: 'soname',
        source: 'ApkCheckPack',
        pattern: 'libdemo.so',
        path: 'lib/x86/libdemo.so'
      }
    ],
    antiHits: [
      {
        category: 'debug',
        source: 'ApkCheckPack',
        description: '调试器检查',
        pattern: 'check',
        path: 'classes2.dex'
      }
    ]
  })
  const result = aggregate([{ id: 'a', data: summarize(analysis) }])
  assert.match(explain('pack', result.pack[0], {}).text, /libdemo.so/)
  assert.match(explain('security', result.security[0], {}).text, /调试器检查.*classes2.dex/)
})

test('permission notes distinguish Android version limits and the impact of special access', async () => {
  const { permissionInfo } = await import('../src/renderer/src/features/stats/permissions.ts')
  const get = (id) => permissionInfo('android.permission.' + id)
  assert.match(get('READ_PHONE_STATE').description, /Android 10.*IMEI.*Android 11.*READ_PHONE_NUMBERS/)
  assert.match(get('BLUETOOTH_ADMIN').description, /Android 12/)
  assert.match(get('CHANGE_WIFI_STATE').description, /Android 10/)
  assert.match(get('ACCESS_BACKGROUND_LOCATION').description, /Android 11/)
  assert.match(get('READ_MEDIA_IMAGES').description, /Android 14/)
  assert.equal(get('SCHEDULE_EXACT_ALARM').risk, '中')
  assert.equal(get('SYSTEM_ALERT_WINDOW').risk, '高')
  assert.equal(get('REQUEST_INSTALL_PACKAGES').risk, '高')
  assert.match(get('health.READ_RESTING_HEART_RATE').name, /静息心率/)
  assert.equal(get('health.WRITE_HEALTH_DATA_HISTORY').risk, '未知')
})

test('common store, badge and push permissions require exact names and avoid invented protection levels', async () => {
  const { permissionInfo } = await import('../src/renderer/src/features/stats/permissions.ts')
  for (const [id, label] of [
    ['com.google.android.gms.permission.AD_ID', /广告/],
    ['com.android.vending.BILLING', /支付|购买/],
    ['com.google.android.c2dm.permission.RECEIVE', /推送/],
    ['com.huawei.android.launcher.permission.CHANGE_BADGE', /角标/],
    ['com.hihonor.push.permission.READ_PUSH_NOTIFICATION_INFO', /推送/],
    ['com.sec.android.provider.badge.permission.WRITE', /角标/],
    ['com.vivo.notification.permission.BADGE_ICON', /角标/],
    ['com.heytap.mcs.permission.RECIEVE_MCS_MESSAGE', /推送/],
    ['com.meizu.flyme.push.permission.RECEIVE', /推送/],
    ['com.miui.home.permission.READ_SETTINGS', /桌面/]
  ]) {
    const result = permissionInfo(id)
    assert.match(result.name, label)
    assert.doesNotMatch(result.protection, /危险权限|普通权限/)
  }
  assert.equal(permissionInfo('dev.custom.permission.AD_ID').risk, '未知')
  assert.equal(permissionInfo('com.android.vending.BILLING.other').risk, '未知')
})

test('common SDK summaries preserve the original rule and exclude same-name custom rules', async () => {
  const { explain } = await import('../src/renderer/src/features/stats/explain.ts')
  const { details } = JSON.parse(rules.catalog)
  const local = createMatcher({ ...rules, custom: [{ type: 0, name: 'libunknown.so', label: 'Mars' }] })
  const groups = aggregate([{ id: 'one', data: summarize(local(info)) }])
  const sdk = groups.sdk.find((g) => g.id.startsWith('lc:'))
  const brief = explain('sdk', sdk, details)
  assert.match(brief.summary, /日志/)
  assert.match(brief.text, /微信/)
  assert.equal(
    explain(
      'native',
      groups.native.find((g) => g.name === 'libmarsxlog.so'),
      details
    ).summary,
    brief.summary
  )
  assert.equal(
    explain(
      'sdk',
      groups.sdk.find((g) => g.id.startsWith('local:')),
      details
    ).summary,
    undefined
  )
})

test('missing cached evidence is called out even with other fresh matches', async () => {
  const { explain } = await import('../src/renderer/src/features/stats/explain.ts')
  const legacy = { ...first, id: 'legacy', data: { ...first.data, detectionNotes: undefined } }
  const group = aggregate([first, legacy]).security[0]
  assert.match(explain('security', group, {}).text, /1 个应用.*重新分析/)
  assert.doesNotMatch(explain('security', aggregate([first]).security[0], {}).text, /重新分析/)
})

test('dictionary entries include current health types and flag nonstandard Android declarations without assuming grants', async () => {
  const { permissionInfo, permissionIds } = await import('../src/renderer/src/features/stats/permissions.ts')
  for (const id of permissionIds) {
    const entry = permissionInfo(id)
    assert.ok(entry.name && entry.description && entry.protection && entry.risk, id)
    assert.doesNotMatch(entry.description, /本地字典暂无说明/)
  }
  assert.equal(permissionInfo('android.permission.health.READ_MENSTRUAL_CYCLE_PHASE').risk, '高')
  assert.match(permissionInfo('android.permission.READ_APP_BADGE').description, /角标/)
  assert.match(permissionInfo('android.permission.SYSTEM_OVERLAY_WINDOW').description, /SYSTEM_ALERT_WINDOW/)
  assert.equal(permissionInfo('android.permission.SYSTEM_OVERLAY_WINDOW').risk, '未知')
  assert.match(permissionInfo('android.permission.FLAG_GRANT_WRITE_URI_PERMISSION').description, /Intent/)
})

test('service notes never shadow framework permission levels outside the android.permission namespace', async () => {
  const { androidPermissions } = await import('../src/renderer/src/features/stats/permissionData.ts')
  const { vendorPermissions } = await import('../src/renderer/src/features/stats/permissions/vendor.ts')
  const { permissionInfo } = await import('../src/renderer/src/features/stats/permissions.ts')
  for (const id of Object.keys(androidPermissions)) assert.equal(vendorPermissions.has(id), false, id)
  assert.equal(permissionInfo('com.android.launcher.permission.INSTALL_SHORTCUT').protection, '普通权限')
})

test('incomplete full scans are retried and a damaged cache summary cannot reach the result list', async () => {
  const hash = await fingerprints(rules)
  const valid = { ...hash, revision: '1', info, data: second.data }
  assert.equal(reuse(valid, '1', hash), 'hit')
  assert.equal(reuse({ ...valid, data: first.data }, '1', hash), 'read')
  assert.equal(reuse({ ...valid, data: { ...second.data, references: undefined } }, '1', hash), 'match')
  assert.equal(reuse({ ...valid, data: { ...second.data, native: null } }, '1', hash), 'read')
})

test('cache validation checks summary entries before aggregating SDK and permission rows', async () => {
  const hash = await fingerprints(rules)
  const status = (change) =>
    reuse({ ...hash, revision: '1', info, data: { ...second.data, ...change } }, '1', hash)
  assert.equal(status({ sdk: ['Mars'], identities: [null] }), 'match')
  assert.equal(status({ permission: [{}] }), 'read')
  assert.equal(status({ partial: undefined }), 'read')
})

test('quick pack matching reuses cached paths, excludes DEX and separates repeat ABIs from independent evidence', async () => {
  const { quickInspector } = await import('../src/renderer/src/features/stats/quick.ts')
  const current = await fingerprints(rules, 'quick')
  const record = { ...current, revision: 'r', data: second.data, info }
  const local = {
    ...rules,
    custom: [
      { type: 11, name: 'libtest.so', label: '本地壳' },
      { type: 13, name: 'libtest.so', label: '仅 DEX' }
    ]
  }
  assert.equal(reuse(record, 'r', await fingerprints(local, 'quick')), 'match')
  assert.equal(reuse(record, 'r', await fingerprints({ ...rules, pack: [] }, 'quick')), 'match')
  const inspect = quickInspector(local)
  const libs = ['lib/arm64-v8a/libjiagu.so', 'lib/x86/libjiagu.so', 'lib/x86/libtest.so'].map((path) => ({
    path
  }))
  const data = summarize(matcher(info, inspect(libs)))
  assert.deepEqual(data.pack.sort(), ['360加固', '本地壳'])
  assert.match(data.detectionNotes.get('pack:360加固').join(' '), /疑似.*lib\/x86\/libjiagu.so/)
  assert.match(data.detectionNotes.get('pack:本地壳')[0], /自定义/)
  assert.deepEqual(inspect([]).packHits, [])
  const extra = inspect([...libs, { path: 'lib/x86/libjgdtc.so' }])
  assert.equal(summarize(matcher(info, extra)).packConfidence['360加固'], '较高')
  assert.match(summarize(matcher(info, extra)).detectionNotes.get('pack:360加固').join(' '), /较高/)
})

test('pack coverage groups product variants by vendor and excludes SDK and packaging-only hits', async () => {
  const { explain } = await import('../src/renderer/src/features/stats/explain.ts')
  function row(id, labels) {
    const packHits = labels.map((label) => ({
      label,
      source: 'ApkCheckPack',
      kind: 'jclass',
      pattern: 'Example',
      path: 'classes2.dex'
    }))
    return { id, data: summarize(matcher(info, { ...emptyInspection(), packHits })) }
  }
  const app = row('a', ['腾讯乐固（VMP）', '腾讯加固', '爱加密5代壳'])
  const list = [app, app, row('b', ['腾讯Bugly', 'XAPK内嵌', 'OPPO安全检测SDK']), failed]
  const stats = aggregate(list)
  assert.deepEqual(stats.hardening, { apps: 1, percent: 50, vendors: 2 })
  assert.deepEqual(aggregate([failed]).hardening, { apps: 0, percent: 0, vendors: 0 })
  const group = stats.pack.find((g) => g.name === '腾讯')
  assert.equal(group.apps.length, 1)
  assert.equal(group.percent, 50)
  assert.match(explain('pack', group, {}).text, /腾讯乐固（VMP）.*classes2.dex/)
  const json = JSON.parse(renderStats('json', list, { mode: 'full' }))
  assert.equal(json.hardening.apps, 1)
  assert.equal(json.apps[0].data.packConfidence['腾讯'], '疑似')
  assert.equal(json.groups.pack.length, 2)
  assert.match(renderStats('csv', list), /"加固分析","腾讯","1","50%"/)
})
