import { readFile, stat, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  customTypes,
  ruleKinds,
  packTypes,
  antiTypes,
  sdkTypes,
  sourceNames,
  type CustomRule,
  type RuleInfo,
  type RuleKind,
  type RuleCenter,
  type RuleSnapshot,
  type RuleVersion
} from '../shared/apk.ts'
import { requireValid, digest, decodePack, type Pack, type DataMap } from './apkSources.ts'
import { atomicWrite } from './atomic.ts'

const MB = 1024 * 1024
export interface RuleSources {
  bundled: string
  profile?: string
  custom?: () => Promise<string | undefined>
}
export async function readBounded(path: string, limit: number) {
  const info = await stat(path)
  if (!info.isFile() || info.size > limit) throw Error('规则文件无效或过大')
  const contents = await readFile(path)
  if (contents.length > limit) throw Error('规则文件过大')
  return contents.toString('utf8')
}
export async function localCustomRules(profile: string) {
  try {
    return await readBounded(join(profile, 'apk-rules', 'custom.json'), 512 * 1024)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}
export function parseCustom(input: string): CustomRule[] {
  const value = JSON.parse(input)
  if (value?.schema !== 1 || !Array.isArray(value.rules) || value.rules.length > 2000)
    throw Error('自定义规则格式无效或超过 2,000 条')
  const keys = new Set<string>()
  let dexBytes = 0
  return value.rules.map(({ type, name, label }: CustomRule) => {
    if (
      typeof type !== 'number' ||
      !Object.hasOwn(customTypes, type) ||
      ![name, label].every(
        (s) => typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= 512 && !/[\r\n]/.test(s)
      )
    )
      throw Error('请填写有效的类型、特征与名称，每项最多 512 字符')
    if (type >= 13) dexBytes += Buffer.byteLength(name)
    // The 16-bit matcher also holds up to 48,000 bytes of bundled feature data.
    requireValid(dexBytes <= 16000, '自定义 DEX 特征总长度不能超过 16,000 字节')
    const key = type + ':' + name
    if (keys.has(key)) throw Error('同类型的特征不能重复')
    keys.add(key)
    return { type, name, label }
  })
}
export async function bundledPack(dir: string, kind: RuleKind): Promise<Pack> {
  if (kind !== 'sdk') return JSON.parse(await readBounded(join(dir, kind + '.json'), MB))
  const { schema, dataVersion, count, sha256, sourceRevision } = JSON.parse(
    await readBounded(join(dir, 'manifest.json'), 8192)
  )
  const content = await readBounded(join(dir, 'catalog.json'), 16 * MB)
  requireValid(digest(content) === sha256, '规则数据损坏')
  requireValid(JSON.parse(content).rules.length === count)
  return { kind, schema, version: dataVersion, revision: sourceRevision, content, sha256 }
}
interface History {
  current: Pack | null
  previous?: Pack | null
}
function version({ version, revision }: Pack): RuleVersion {
  return { version, revision }
}

export function ruleStore(sources: RuleSources) {
  const folder = sources.profile ? join(sources.profile, 'apk-rules') : undefined
  const cache = new Map<RuleKind, { base: Pack; data: DataMap[RuleKind] }>()
  async function read<K extends RuleKind>(kind: K, warnings: string[] = []) {
    let cached = cache.get(kind)
    if (!cached) {
      const base = await bundledPack(sources.bundled, kind)
      cached = { base, data: decodePack(kind, base) }
      cache.set(kind, cached)
    }
    const { base } = cached
    let state: History = { current: null }
    let installed: DataMap[K] | undefined
    if (folder) {
      try {
        const candidate: History = JSON.parse(await readBounded(join(folder, kind + '-state.json'), 48 * MB))
        requireValid(candidate && Object.hasOwn(candidate, 'current'))
        if (candidate.current !== null) installed = decodePack(kind, candidate.current)
        if (candidate.previous !== undefined && candidate.previous !== null) {
          try {
            decodePack(kind, candidate.previous)
          } catch {
            delete candidate.previous
            warnings.push(sourceNames[kind] + '的回退版本已损坏。')
          }
        }
        state = candidate
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
          warnings.push(sourceNames[kind] + '更新包不可用，已使用内置规则。')
      }
    }
    const current = state.current ?? base
    const data = installed ?? (cached.data as DataMap[K])
    const previous = state.previous === undefined ? undefined : (state.previous ?? base).version
    return { base, current, state, previous, data }
  }
  async function custom(warnings: string[]) {
    try {
      const raw = await sources.custom?.()
      return { rules: raw === undefined ? [] : parseCustom(raw), id: digest(raw ?? '') }
    } catch {
      warnings.push('自定义规则文件无效，本次已跳过。请先检查 custom.json。')
      return { rules: [], id: 'invalid' }
    }
  }
  async function save(name: string, content: string) {
    requireValid(folder)
    await mkdir(folder, { recursive: true })
    await atomicWrite(join(folder, name), (f) => f.writeFile(content))
  }
  async function customBackup() {
    const { rules, id } = await custom([])
    requireValid(id !== 'invalid', '自定义规则不可读取，已取消导出。请先检查 custom.json')
    return { schema: 1, rules }
  }
  async function saveCustom(rules: CustomRule[], id: string) {
    const active = await custom([])
    requireValid(id === active.id && id !== 'invalid', '自定义规则已变更或不可读取，请重新打开规则管理')
    const clean = parseCustom(JSON.stringify({ schema: 1, rules }))
    const content = JSON.stringify({ schema: 1, rules: clean }, null, 2) + '\n'
    requireValid(Buffer.byteLength(content) <= 512 * 1024, '自定义文件不能超过 512 KiB')
    await save('custom.json', content)
  }
  async function change(kind: RuleKind, next: Pack | 'reset' | 'rollback') {
    const { state, current, base } = await read(kind)
    const target = next === 'rollback' ? state.previous : next === 'reset' ? null : next
    requireValid(target !== undefined, '没有可回退的版本')
    if (target !== null) decodePack(kind, target)
    requireValid(
      (target ?? base).sha256 !== current.sha256 || (target ?? base).version !== current.version,
      '已经是此版本'
    )
    const active =
      target && !(target.sha256 === base.sha256 && target.version === base.version)
        ? { kind, schema: 1, ...version(target), sha256: target.sha256, content: target.content }
        : null
    requireValid(Buffer.byteLength(JSON.stringify(active)) < 24 * MB - 1024, '规则包过大')
    const content = JSON.stringify({ current: active, previous: state.current })
    requireValid(Buffer.byteLength(content) <= 48 * MB, '规则包过大')
    await save(kind + '-state.json', content)
  }
  async function center(): Promise<RuleCenter> {
    const warnings: string[] = []
    const sets = await Promise.all(
      ruleKinds.map(async (kind) => {
        const { current, state, previous, data } = await read(kind, warnings)
        const rows = describe(kind, data)
        return {
          kind,
          ...version(current),
          previous,
          count: kind === 'pack' ? (data as DataMap['pack']).length : rows.length,
          builtin: !state.current,
          rows
        }
      })
    )
    const local = await custom(warnings)
    return { sets, custom: local.rules, customId: local.id, warnings }
  }
  async function snapshot(): Promise<RuleSnapshot> {
    const warnings: string[] = []
    const [sdk, pack, anti, local] = await Promise.all([
      read('sdk', warnings),
      read('pack', warnings),
      read('anti', warnings),
      custom(warnings)
    ])
    return {
      dataVersion: sdk.current.version,
      count: sdk.data.rules.length,
      catalog: sdk.current.content,
      pack: pack.data,
      anti: anti.data,
      custom: local.rules,
      warnings,
      versions: { sdk: version(sdk.current), pack: version(pack.current), anti: version(anti.current) }
    }
  }
  return { read, change, center, snapshot, saveCustom, customBackup }
}
export function loadApkRules(sources: RuleSources) {
  return ruleStore(sources).snapshot()
}

function describe(kind: RuleKind, data: DataMap[RuleKind]): RuleInfo['rows'] {
  if (kind === 'sdk')
    return (data as DataMap['sdk']).rules.map((r) => ({
      name: r.name,
      label: r.label,
      type: sdkTypes[r.type] + (r.isRegexRule ? ' · 正则' : '')
    }))
  if (kind === 'anti')
    return (data as DataMap['anti']).map((r) => ({
      name: r.pattern,
      label: r.description,
      type: antiTypes[r.category]
    }))
  return (data as DataMap['pack']).flatMap((r) =>
    (Object.keys(packTypes) as (keyof typeof packTypes)[]).flatMap((f) =>
      r[f].map((name) => ({ name, label: r.label, type: packTypes[f] }))
    )
  )
}
export function checkDue(
  interval: import('../shared/apk').Interval,
  last: number,
  startup: boolean,
  now: number
) {
  if (interval === 'startup') return startup
  if (interval === 'off') return false
  return !last || now - last >= (interval === 'daily' ? 1 : 7) * 86400000
}
