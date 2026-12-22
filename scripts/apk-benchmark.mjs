// Run once per sample in its own Node process so peak RSS is attributable to that sample.
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { ruleStore } from '../src/main/apkRules.ts'
import { analyze } from '../src/renderer/src/features/apk/analyze.ts'
const file = process.argv[2]
const meta = file && (await stat(file))
if (!meta || !meta.isFile() || meta.size > 512 * 1024 * 1024) throw Error('请选择一个不超过 512 MiB 的测试包')
const store = ruleStore({ bundled: 'build/apk-rules' })
const start = performance.now()
const rules = await store.snapshot()
const ready = performance.now()
const data = await readFile(file)
const loaded = performance.now()
const result = await analyze(data, rules)
const done = performance.now()
await store.snapshot()
const warm = performance.now()
const rss = process.resourceUsage().maxRSS
console.log(
  JSON.stringify({
    file: basename(file),
    bytes: data.byteLength,
    packageName: result.packageName,
    version: result.versionName,
    dex: result.inspection.dexCount,
    sdks: result.sdks.length,
    pack: result.packGroups?.length ?? new Set(result.inspection.packHits.map((h) => h.label)).size,
    security: result.inspection.antiHits.length,
    coldRulesMs: Math.round(ready - start),
    fileReadMs: Math.round(loaded - ready),
    analyzeMs: Math.round(done - loaded),
    warmRulesMs: Math.round(warm - done),
    peakRssMiB: Math.round(rss / 1024)
  })
)
