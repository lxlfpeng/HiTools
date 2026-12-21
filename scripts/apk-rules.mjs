// Maintainer-only conversion of a trusted upstream checkout after generated:generate.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const root = resolve(process.argv[2] || '../LibChecker-Web', 'packages/shared')
const load = (name) => import(pathToFileURL(resolve(root, 'src/generated/libchecker-' + name + '.js')).href)
const { manifest } = JSON.parse(await readFile(resolve(root, 'rules.lock.json'), 'utf8'))
const core = await load('rules-core')
if (
  core.LIBCHECKER_ASSET_VERSION !== manifest.artifacts.portable.sha256 ||
  core.LIBCHECKER_DATA_VERSION !== manifest.dataVersion
)
  throw Error('请先重新生成上游规则')
const rules = core.LIBCHECKER_RULES_CORE
const details = (await load('rules-detail')).LIBCHECKER_RULE_DETAILS
const icons = (await load('sdk-icons')).LIBCHECKER_SDK_ICON_SVGS
const data = JSON.stringify({ rules, details, icons }) + '\n'
const descriptor = {
  schema: 1,
  dataVersion: manifest.dataVersion,
  sourceRevision: manifest.sourceRevision,
  count: rules.length,
  sha256: createHash('sha256').update(data).digest('hex')
}
await writeFile('build/apk-rules/catalog.json', data)
await writeFile('build/apk-rules/manifest.json', JSON.stringify(descriptor, null, 2) + '\n')
console.log(descriptor)
