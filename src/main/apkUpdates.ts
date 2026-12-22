import { fromBufferPromise } from 'yauzl'
import { buffer } from 'node:stream/consumers'
import { ruleTypes, type RuleKind, type RuleVersion } from '../shared/apk.ts'
import {
  digest,
  decodePack,
  encodePack,
  validVersion,
  requireValid,
  parsePackSource,
  parseAntiSource,
  type Pack,
  type Catalog
} from './apkSources.ts'

const sdkBase = 'https://raw.githubusercontent.com/LibChecker/LibChecker-Rules/rules-data/'
const project = 'moyuwa/ApkCheckPack'
const mb = 1024 * 1024
async function download(url: string, max: number) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
    headers: { 'User-Agent': 'HiTools-APK-Rules' }
  })
  if (!response.ok || !response.body) throw Error('读取上游规则失败，HTTP ' + response.status)
  const parts: Buffer[] = []
  let length = 0
  const reader = response.body.getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      requireValid(length <= max, '下载内容超出限制')
      parts.push(Buffer.from(value))
    }
  } finally {
    await reader.cancel()
  }
  return Buffer.concat(parts)
}
export interface Release extends RuleVersion {
  artifact?: { path: string; size: number; sha256: string; count: number }
}
export async function checkRelease(kind: RuleKind): Promise<Release> {
  if (kind !== 'sdk') {
    // Both Go tables come from a fixed commit published in the upstream Atom feed.
    const feed = (await download('https://github.com/' + project + '/commits/main.atom', 2 * mb)).toString()
    const entry = feed.match(/<entry>([\s\S]*?)<\/entry>/)?.[1]
    const revision = entry?.match(/<id>tag:github.com,2008:Grit::Commit\/([a-f0-9]{40})<\/id>/)?.[1]
    const stamp = entry?.match(/<updated>([^<]+)<\/updated>/)?.[1]
    requireValid(revision && stamp, '未找到上游发布记录')
    const version = { version: Date.parse(stamp) / 1000, revision }
    validVersion(version)
    return version
  }
  const m = JSON.parse((await download(sdkBase + 'manifest.json', mb)).toString())
  const result = { version: m.dataVersion, revision: m.sourceRevision }
  validVersion(result)
  const a = m.artifacts?.portable
  requireValid(
    m.schemaVersion === 5 &&
      m.minimumReader?.portable <= 5 &&
      a?.schemaVersion === 5 &&
      a.minimumReaderVersion <= 5 &&
      a.path === 'releases/' + m.dataVersion + '/portable-v5.zip' &&
      Number.isSafeInteger(a.size) &&
      a.size > 0 &&
      a.size <= 32 * mb &&
      /^[a-f0-9]{64}$/.test(a.sha256),
    '不兼容的 LibChecker 发布清单'
  )
  return { ...result, artifact: { path: a.path, size: a.size, sha256: a.sha256, count: m.ruleCount } }
}

export async function portablePack(bytes: Buffer, release: Release): Promise<Pack> {
  const a = release.artifact
  requireValid(a && bytes.length === a.size && digest(bytes) === a.sha256, 'LibChecker 下载校验失败')
  const archive = await fromBufferPromise(bytes, { strictFileNames: true })
  const files = new Map<string, string>()
  let total = 0
  try {
    requireValid(archive.entryCount <= 10000)
    for await (const entry of archive.eachEntry()) {
      const name = entry.fileName
      total += entry.uncompressedSize
      requireValid(
        total <= 64 * mb &&
          !files.has(name) &&
          !entry.isEncrypted() &&
          /^(?:(?:core|metadata|matching-fixtures)\.json|details\/[A-Fa-f0-9-]+\/\d+\.json|icons\/(?:index\.json|ic_lib_\w+\.svg))$/.test(
            name
          ),
        '规则压缩包包含无效条目'
      )
      files.set(name, (await buffer(await archive.openReadStreamPromise(entry))).toString())
    }
  } finally {
    archive.close()
  }
  const json = (path: string) => JSON.parse(files.get(path) ?? '')
  const metadata = json('metadata.json')
  const core = json('core.json')
  requireValid(
    metadata.dataVersion === release.version &&
      metadata.sourceRevision === release.revision &&
      metadata.schemaVersion === 5 &&
      core.schemaVersion === 5 &&
      metadata.ruleCount === a.count &&
      core.rules.length === a.count,
    '规则清单与数据不符'
  )
  const icons: Record<string, string> = {}
  for (const [key, value] of files) if (key.endsWith('.svg')) icons[key.slice(6, -4)] = value
  const rules = []
  const details: Catalog['details'] = {}
  interface Row {
    priority: number
    id: number
  }
  for (const row of core.rules.sort((x: Row, y: Row) => x.priority - y.priority || x.id - y.id)) {
    const { type, name, label, iconIndex, isRegexRule, regexName, id, uuid, detailPath } = row
    if (!ruleTypes.includes(type)) continue
    const iconName = row.iconId || 'ic_sdk_placeholder'
    const rule = {
      type,
      name,
      label,
      iconIndex,
      isRegexRule,
      regexName,
      iconName,
      singleColorIcon: row.isSimpleColorIcon,
      detailKey: undefined as string | undefined
    }
    if (detailPath) {
      requireValid(detailPath === 'details/' + uuid + '/' + id + '.json')
      const raw = json(detailPath)
      requireValid(raw.uuid === uuid && Array.isArray(raw.data))
      let key = type + '::' + (isRegexRule && regexName ? 'regex/' + regexName : name)
      if (details[key]) rule.detailKey = key = key + '::' + id
      const locales: Catalog['details'][string]['locales'] = Object.create(null)
      for (const { locale, data } of raw.data)
        locales[locale] = {
          label: data.label,
          team: data.dev_team,
          description: data.description,
          source: data.source_link ?? data.source
        }
      details[key] = { uuid, locales }
    }
    rules.push(rule)
  }
  const result = encodePack('sdk', release, { rules, details, icons })
  decodePack('sdk', result)
  return result
}

export async function downloadPack(kind: RuleKind, release: Release) {
  validVersion(release)
  if (kind === 'sdk') {
    requireValid(release.artifact?.path === 'releases/' + release.version + '/portable-v5.zip')
    return portablePack(await download(sdkBase + release.artifact.path, 32 * mb), release)
  }
  const source = (
    await download(
      'https://raw.githubusercontent.com/' + project + '/' + release.revision + '/pkg/' + kind + '/data.go',
      mb
    )
  ).toString()
  const data = kind === 'pack' ? parsePackSource(source) : parseAntiSource(source)
  const pack = encodePack(kind, release, data)
  decodePack(kind, pack)
  return pack
}
