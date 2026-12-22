import { readAndroidPackageInfo } from '../../LibChecker-Web/packages/shared/src/apk.js'
import { createSdkMarkerAnnotator } from '../../LibChecker-Web/packages/shared/src/sdk-markers.js'
import { LIBCHECKER_RULES_CORE } from '../../LibChecker-Web/packages/shared/src/generated/libchecker-rules-core.js'
import { loadApkRules } from '../src/main/apkRules.ts'
import { analyze } from '../src/renderer/src/features/apk/analyze.ts'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
const executable = process.env.APKCHECKPACK
if (!executable || process.argv.length < 3) throw Error('请设置 APKCHECKPACK 并提供待对比的 APK 文件')
const rules = await loadApkRules({ bundled: 'build/apk-rules' })
for (const file of process.argv.slice(2)) {
  const bytes = readFileSync(file)
  const lc = await readAndroidPackageInfo(bytes)
  assert.ok(!lc.archive, '请使用单个 APK 文件进行对比')
  const marked = createSdkMarkerAnnotator(LIBCHECKER_RULES_CORE)(lc, () => '')
  const r = await analyze(bytes, rules)
  assert.equal(lc.packageName, r.packageName)
  const markers = (rows) =>
    rows
      .filter((x) => x.sdk || x.sdkName)
      .map((x) => [x.type || x.abi, x.name].join(':'))
      .sort()
  assert.deepEqual(markers(marked.nativeLibraries), markers(r.libraries))
  assert.deepEqual(markers(Object.values(marked.components).flat()), markers(r.components))
  const ref = execFileSync(executable, ['-r=false', '-cert=false', '-sdk=false', '-f', resolve(file)], {
    encoding: 'utf8',
    timeout: 90000,
    maxBuffer: 16 * 1024 * 1024
  })
  assert.match(ref, /安全检测特征扫描结果/)
  const expected = new Set(Array.from(ref.matchAll(/- (.+?\.dex) -> (.+?) \(/g), (m) => m[1] + ':' + m[2]))
  const actual = new Set(r.inspection.antiHits.map((h) => h.path + ':' + h.pattern))
  assert.deepEqual(actual, expected)
  const pack = ref
    .split('安全检测特征扫描结果')[0]
    .split('\n')
    .filter((line) => line.includes(' -> '))
  assert.equal(r.inspection.packHits.length, pack.length)
  for (const h of r.inspection.packHits)
    assert.ok(
      pack.some((line) => line.includes(h.label) && line.includes(h.kind === 'soregex' ? h.path : h.pattern))
    )
  console.log(
    file,
    'matched Library / component SDK markers',
    markers(r.libraries).length,
    markers(r.components).length,
    'pack / security',
    pack.length,
    actual.size
  )
}
