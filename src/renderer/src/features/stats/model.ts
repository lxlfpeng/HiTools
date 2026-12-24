import type { AdbResults } from '../../../../shared/adb.ts'
import type { ApkInfo } from '../../../../../vendor/libchecker/apk.js'
import type { Analysis } from '../apk/analyze.ts'
import { antiTypes, packTypes, type RuleSnapshot } from '../../../../shared/apk.ts'
import { nonHardening, packVendor, quickRules } from './hardening.ts'

export const dimensions = {
  sdk: 'SDK 统计',
  native: 'Native 库',
  pack: '加固分析',
  security: '安全特征',
  permission: '权限',
  unknown: '未识别库'
}
export type ScanMode = 'quick' | 'full'
export type Dimension = keyof typeof dimensions
export const keys = Object.keys(dimensions) as Dimension[]
export const scopes = { all: '全部应用', user: '用户应用', system: '系统应用', manual: '手动选择' }
export type Scope = keyof typeof scopes
export type AppEntry = AdbResults['scanApps']['rows'][number]
export interface Row extends AppEntry {
  cacheUse?: 'hit' | 'match'
  data?: Summary
  error?: string
}
export type Summary = ReturnType<typeof summarize>
export function pickApps<T extends AppEntry>(rows: T[], scope: Scope, selected: string[]) {
  const wanted = new Set(selected)
  return [...new Map(rows.map((a) => [a.id, a])).values()].filter(
    (a) => scope === 'all' || (scope === 'manual' ? wanted.has(a.id) : a.system === (scope === 'system'))
  )
}
const unique = (values: string[]) => [...new Set(values)]
export function summarize(r: Analysis) {
  // Bound the examples retained for the group explanation. Raw DEX data stays out of the cache.
  const detectionNotes = new Map<string, string[]>()
  function note(key: string, value: string) {
    const notes = detectionNotes.get(key) ?? []
    const example = value.slice(0, 300)
    if (notes.length < 3 && !notes.includes(example)) notes.push(example)
    detectionNotes.set(key, notes)
  }
  const pack = r.packGroups.filter((g) => !nonHardening.has(g.label))
  const confidence = new Map<string, string>()
  for (const group of pack) {
    const vendor = packVendor(group.label)
    // Take the strongest individual product match. Shared files across products
    // of a vendor must not raise confidence by themselves.
    if (!confidence.has(vendor) || group.confidence === '较高') confidence.set(vendor, group.confidence)
    const key = 'pack:' + group.label
    const prefix = [group.source, group.confidence === '较高' ? '置信度较高' : '疑似']
    // Prefer independent files before showing duplicate ABI copies of a library.
    for (const e of group.evidence) {
      const pattern = e.patterns[0]
      const path = e.paths[0]
      const finding = path === pattern ? path : pattern + ' · ' + path
      note(key, [...prefix, packTypes[e.kinds[0]], finding].join(' · '))
    }
    for (const e of group.evidence) {
      for (const path of e.paths.slice(1)) note(key, [...prefix, path].join(' · '))
    }
  }
  for (const hit of r.inspection.antiHits)
    note('security:' + antiTypes[hit.category], [hit.source, hit.description, hit.path].join(' · '))
  return {
    label: r.appName,
    iconNames: r.iconNames,
    references: r.references,
    detectionNotes,
    version: r.versionName,
    partial: r.inspection.partial,
    sdk: r.sdks.map((s) => s.name),
    identities: r.sdks.map(({ id, name, aliases, category }) => ({ id, name, aliases, category })),
    native: unique(r.libraries.map((l) => l.name)),
    packConfidence: Object.fromEntries(confidence),
    pack: unique(pack.map((g) => g.label)),
    security: unique(r.inspection.antiHits.map((h) => antiTypes[h.category])),
    permission: unique(r.permissions),
    unknown: unique(r.libraries.filter((l) => !l.sdkName).map((l) => l.name))
  }
}

export interface Group {
  id: string
  aliases?: string[]
  category?: string
  name: string
  apps: Row[]
  percent: number
}
export function groupIconName(kind: Dimension, group: Group) {
  if (kind !== 'sdk' && kind !== 'native') return
  let icon: string | undefined
  for (const app of group.apps) {
    const current = app.data?.iconNames[kind].get(group.id)
    // The same .so can belong to unrelated libraries in different apps.
    if (kind === 'native' && !current) return
    if (icon && current && current !== icon) return
    icon ??= current
  }
  return icon
}
const byName = new Intl.Collator('zh-CN')
export function aggregate(rows: Row[]) {
  const scanned = pickApps(rows, 'all', []).filter((a) => a.data)
  const total = scanned.length
  const result = {} as Record<Dimension, Group[]>
  const coverage = (n: number) => (total ? Math.round((1000 * n) / total) / 10 : 0)
  for (const key of keys) {
    const groups = new Map<string, Group>()
    for (const a of scanned) {
      const values =
        key === 'sdk'
          ? a.data!.identities
          : a.data![key].map((name) => ({ id: key === 'pack' ? packVendor(name) : name, name }))
      for (const value of values) {
        let group = groups.get(value.id)
        if (!group) {
          group =
            key === 'pack'
              ? { id: value.id, name: value.id, aliases: [], apps: [], percent: 0 }
              : { ...value, apps: [], percent: 0 }
          groups.set(value.id, group)
        }
        if (key === 'pack' && !group.aliases!.includes(value.name)) group.aliases!.push(value.name)
        if (group.apps.at(-1) !== a) group.apps.push(a)
      }
    }
    result[key] = [...groups.values()].sort(
      (a, b) => b.apps.length - a.apps.length || byName.compare(a.name, b.name)
    )
    for (const g of result[key]) g.percent = coverage(g.apps.length)
  }
  const buckets = new Map<string, { apps: Set<string>; sdks: string[] }>()
  for (const group of result.sdk) {
    const name = group.category!
    const bucket = buckets.get(name) ?? { apps: new Set<string>(), sdks: [] as string[] }
    for (const a of group.apps) bucket.apps.add(a.id)
    bucket.sdks.push(group.name)
    buckets.set(name, bucket)
  }
  const categories = [...buckets]
    .map(([name, b]) => ({ name, apps: [...b.apps], sdks: b.sdks, percent: coverage(b.apps.size) }))
    .sort((a, b) => b.apps.length - a.apps.length || byName.compare(a.name, b.name))
  const apps = scanned.filter((a) => a.data!.pack.length).length
  const hardening = {
    apps,
    percent: coverage(apps),
    vendors: result.pack.filter((g) => g.name !== '未知厂商').length
  }
  return { ...result, hardening, categories, total, partial: scanned.filter((a) => a.data?.partial).length }
}

// Retain the parser inputs for SDK matching, including nativeValidation, but
// never cache an APK, icon, DEX bytes or signing certificates.
export function features(info: ApkInfo): ApkInfo {
  const {
    appName,
    packageName,
    versionName,
    versionCode,
    minSdk,
    targetSdk,
    compileSdk,
    buildFeatures,
    nativeLibraries,
    components,
    permissions
  } = info
  return {
    appName,
    packageName,
    versionName,
    versionCode,
    minSdk,
    targetSdk,
    compileSdk,
    buildFeatures,
    nativeLibraries,
    components,
    permissions,
    icon: null,
    signatures: { schemes: [], certificates: [] }
  }
}
async function digest(value: unknown) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}
// Bump on changes to identity, taxonomy or summary layout. Old full-scan
// records retain the input needed to upgrade locally without another pull.
const summaryVersion = 4
export const quickSignature = 'quick-v1'
export async function fingerprints(rules: RuleSnapshot, mode: ScanMode = 'full') {
  const { catalog, pack, anti, custom } = rules
  const [sdk, inspection] = await Promise.all([
    digest([
      summaryVersion,
      catalog,
      custom.filter((r) => r.type < 10),
      ...(mode === 'quick' ? [quickRules(rules)] : [])
    ]),
    mode === 'quick' ? quickSignature : digest([pack, anti, custom.filter((r) => r.type >= 10)])
  ])
  return { sdk, inspection }
}
type Fingerprints = Awaited<ReturnType<typeof fingerprints>>
export interface RecordData extends Fingerprints {
  revision: string
  info: ApkInfo
  data: Summary
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}
export function reuse(record: RecordData | undefined, revision: string, current: Fingerprints) {
  if (!revision || !record || record.revision !== revision || record.inspection !== current.inspection)
    return 'read'
  const { data, info } = record
  if (
    !data ||
    !info ||
    data.partial !== false ||
    typeof data.label !== 'string' ||
    typeof data.version !== 'string' ||
    !Array.isArray(info.nativeLibraries) ||
    !info.components ||
    ![data.native, data.permission, data.pack, data.security].every(strings) ||
    (data.detectionNotes !== undefined && !(data.detectionNotes instanceof Map))
  )
    return 'read'
  // Quick scans can rebuild both SDK and packing results from the retained
  // manifest and library paths. Full scans must preserve original DEX findings.
  if (
    record.sdk !== current.sdk ||
    data.pack.some((name) => nonHardening.has(name)) ||
    !strings(data.sdk) ||
    !strings(data.unknown) ||
    !Array.isArray(data.identities) ||
    data.sdk.length !== data.identities.length ||
    !data.identities.every(
      (entry, i) =>
        typeof entry?.id === 'string' &&
        entry.name === data.sdk[i] &&
        typeof entry.category === 'string' &&
        strings(entry.aliases)
    ) ||
    !(data.references?.sdk instanceof Map) ||
    !(data.references?.native instanceof Map) ||
    !(data.iconNames?.sdk instanceof Map) ||
    !(data.iconNames?.native instanceof Map)
  )
    return 'match'
  return 'hit'
}
export const appLabel = (r: Row) => r.label || r.data?.label || r.id
export function renderStats(
  format: 'json' | 'csv',
  rows: Row[],
  context?: { mode?: ScanMode; [field: string]: unknown }
) {
  const { total, partial, categories, hardening, ...groups } = aggregate(rows)
  if (format === 'json')
    return JSON.stringify(
      {
        schema: 1,
        context,
        total,
        partial,
        categories,
        hardening,
        skipped: context?.mode === 'quick' ? ['security'] : [],
        apps: rows.map(({ id, system, label, version, data, error }) => ({
          id,
          system,
          label,
          version,
          data: data && { ...data, iconNames: undefined, references: undefined, detectionNotes: undefined },
          error
        })),
        groups: Object.fromEntries(
          keys.map((k) => [k, groups[k].map((g) => ({ ...g, apps: g.apps.map((a) => a.id) }))])
        )
      },
      null,
      2
    )
  const csv = (fields: string[]) =>
    fields
      .map((f) => '"' + (/^\s*[=+@-]|^[\t\r\n]/.test(f) ? "'" : '') + f.replaceAll('"', '""') + '"')
      .join(',')
  const lines = [
    csv([
      '类别',
      '名称',
      '应用数',
      '覆盖率',
      '应用',
      '包名',
      '版本',
      '扫描状态',
      'SDK 分类',
      '扫描模式',
      'SDK 标识'
    ])
  ]
  function add(a: Row, k?: Dimension, g?: Group) {
    lines.push(
      csv([
        k ? dimensions[k] : '应用列表',
        g?.name ?? '',
        g ? String(g.apps.length) : '',
        g ? g.percent + '%' : '',
        appLabel(a),
        a.id,
        a.version || a.data?.version || '',
        a.error || (a.data?.partial ? '部分结果' : '成功'),
        g?.category ?? '',
        context?.mode === 'quick' ? '快速扫描' : '完整扫描',
        k === 'sdk' ? (g?.id ?? '') : ''
      ])
    )
  }
  for (const a of rows) add(a)
  for (const k of keys) for (const g of groups[k]) for (const a of g.apps) add(a, k, g)
  return '\uFEFF' + lines.join('\r\n')
}
