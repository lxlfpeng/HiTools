import { createHash } from 'node:crypto'
import {
  antiTypes,
  packTypes,
  ruleTypes,
  type PackRule,
  type AntiRule,
  type RuleKind,
  type RuleVersion
} from '../shared/apk.ts'
import { isLibCheckerRule } from '../../vendor/libchecker/contracts.js'

export const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
export interface Pack extends RuleVersion {
  schema: 1
  kind: RuleKind
  sha256: string
  content: string
}
export function encodePack(kind: RuleKind, version: RuleVersion, data: unknown): Pack {
  const content = JSON.stringify(data)
  return {
    schema: 1,
    kind,
    version: version.version,
    revision: version.revision,
    content,
    sha256: digest(content)
  }
}
export function requireValid(ok: unknown, message = '规则数据格式无效'): asserts ok {
  if (!ok) throw Error(message)
}
export function validVersion(value: RuleVersion) {
  requireValid(
    Number.isSafeInteger(value.version) &&
      value.version > 0 &&
      value.version <= 253402300799 &&
      typeof value.revision === 'string' &&
      /^[a-f0-9]{40}$/.test(value.revision),
    '版本标识无效'
  )
}
export function textField(s: unknown): s is string {
  return typeof s === 'string' && s.length > 0 && s.length <= 1024 && !/[\r\n\0]/.test(s)
}
function pattern(value: string, unicode = false) {
  requireValid(textField(value) && !/\\[1-9]|\(\?[=!<]|\)[+*{]/.test(value), '不支持的正则规则')
  requireValid(
    (value.match(/[+*?{]/g)?.length ?? 0) <= 8 && !/\{(?!\d{1,2}\})/.test(value),
    '不支持的正则重复次数'
  )
  try {
    new RegExp(value, unicode ? 'u' : '')
  } catch {
    throw Error('无效的正则规则')
  }
}

export interface Catalog {
  rules: {
    name: string
    label: string
    type: (typeof ruleTypes)[number]
    isRegexRule: boolean
    detailKey?: string
  }[]
  details: Record<
    string,
    {
      uuid: string
      locales: Record<string, { label?: string; description?: string; team?: string; source?: string }>
    }
  >
  icons: Record<string, string>
}
export type DataMap = { sdk: Catalog; pack: PackRule[]; anti: AntiRule[] }
function dictionary(value: unknown) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
export function decodePack<K extends RuleKind>(kind: K, pack: Pack): DataMap[K] {
  requireValid(
    pack?.schema === 1 &&
      pack.kind === kind &&
      typeof pack.content === 'string' &&
      digest(pack.content) === pack.sha256,
    '规则类型或校验值不匹配'
  )
  validVersion(pack)
  const data = JSON.parse(pack.content)
  if (kind === 'sdk') {
    requireValid(dictionary(data))
    const { rules, details, icons } = data as Catalog
    requireValid(
      Array.isArray(rules) &&
        rules.length > 0 &&
        rules.length <= 50000 &&
        dictionary(details) &&
        dictionary(icons)
    )
    const seen = new Set<string>()
    for (const r of rules) {
      requireValid(dictionary(r))
      const id = r.type + ':' + r.name
      requireValid(
        isLibCheckerRule(r) &&
          ruleTypes.includes(r.type) &&
          textField(r.name) &&
          textField(r.label) &&
          (r.detailKey === undefined || (textField(r.detailKey) && Object.hasOwn(details, r.detailKey))) &&
          !seen.has(id)
      )
      seen.add(id)
      if (r.isRegexRule) pattern(r.name, true)
    }
    for (const d of Object.values(details)) {
      requireValid(dictionary(d) && textField(d.uuid) && dictionary(d.locales))
      for (const l of Object.values(d.locales)) {
        requireValid(dictionary(l))
        for (const field of [l.label, l.description, l.team, l.source])
          requireValid(field == null || typeof field === 'string')
      }
    }
    for (const [name, svg] of Object.entries(icons)) {
      // Icons are only ever used as data: images, never injected into markup.
      requireValid(
        /^ic_[a-zA-Z0-9_]+$/.test(name) &&
          typeof svg === 'string' &&
          svg.length <= 262144 &&
          /<(ns0:)?svg\b/.test(svg) &&
          !/<(?:script|foreignObject|image|use|!)|\son\w+\s*=|href\s*=|url\(\s*[^#]/i.test(svg),
        '规则图标无效'
      )
    }
  } else {
    requireValid(Array.isArray(data) && data.length > 0 && data.length <= 2000)
    // Bound the combined byte trie to less than 50,000 states in the worker.
    let bytes = 0
    if (kind === 'pack') {
      let total = 0
      const names = new Set()
      for (const r of data as PackRule[]) {
        requireValid(textField(r.label) && !names.has(r.label))
        names.add(r.label)
        for (const field of Object.keys(packTypes) as (keyof typeof packTypes)[]) {
          requireValid(Array.isArray(r[field]) && r[field].every(textField))
          total += r[field].length
          requireValid(total <= 10000, '加固特征过多')
        }
        r.soregex.forEach((value) => pattern(value))
        for (const marker of r.jclass) bytes += Buffer.byteLength(marker)
      }
    } else
      for (const r of data as AntiRule[]) {
        requireValid(
          typeof r.category === 'string' &&
            Object.hasOwn(antiTypes, r.category) &&
            textField(r.pattern) &&
            textField(r.description)
        )
        bytes += Buffer.byteLength(r.pattern)
      }
    requireValid(bytes <= (kind === 'pack' ? 12000 : 36000), 'DEX 特征过多')
  }
  return data
}

// Parse only the two upstream data declarations. Never run Go or evaluate downloaded expressions.
export function parsePackSource(source: string): PackRule[] {
  const rows: PackRule[] = []
  const body = source.split('var PackRules = map[string]PackRule{')[1]?.trim()
  requireValid(body?.endsWith('}'), '加固规则源码结构已变化')
  for (const block of body
    .slice(0, -1)
    .trim()
    .split(/\r?\n\s*\},/)) {
    if (!block.trim()) continue
    const [first, ...lines] = block.trim().split(/\r?\n/)
    const label = /^`([^`]+)`:\s*\{$/.exec(first)?.[1]
    requireValid(label && lines.length === 5, '加固规则分组格式有误')
    const fields = new Map<string, string[]>()
    for (const line of lines) {
      const m = /^\s*(\w+):\s*\[\]string\{(.*)\},\s*$/.exec(line)
      requireValid(m && /^(?:`[^`]+`(?:,\s*`[^`]+`)*)?$/.test(m[2]), '加固规则列表格式有误')
      fields.set(m[1].toLowerCase(), [
        ...new Set(
          [...m[2].matchAll(/`([^`]+)`/g)].map((v) => v[1]).filter((s) => !s.trim().startsWith('//'))
        )
      ])
    }
    requireValid(Object.keys(packTypes).every((k) => fields.has(k)))
    rows.push({ label, ...Object.fromEntries(fields) } as PackRule)
  }
  requireValid(rows.length)
  return rows
}
export function parseAntiSource(source: string): AntiRule[] {
  const map = {
    RootFilePatterns: 'root',
    RootAppPatterns: 'root',
    EmulatorPatterns: 'emulator',
    DebugPatterns: 'debug',
    ProxyPatterns: 'proxy'
  } as const
  const rows: AntiRule[] = []
  for (const key of Object.keys(map) as (keyof typeof map)[]) {
    const group = source
      .split('var ' + key + ' = []DetectionPattern{')[1]
      ?.match(/^([\s\S]*?)\r?\n\}/)?.[1]
      .trim()
    requireValid(group, '安全规则源码结构已变化')
    for (const line of group.split(/\r?\n/)) {
      const m = /^\s*\{Pattern: "([^"]+)", Description: "([^"]+)"\},\s*$/.exec(line)
      requireValid(m, '安全规则格式有误')
      rows.push({ category: map[key], pattern: m[1], description: m[2] })
    }
  }
  return rows
}
