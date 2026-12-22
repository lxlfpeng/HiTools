export const ruleTypes = [0, 1, 2, 3, 4, 9] as const
export type RuleType = (typeof ruleTypes)[number]
export interface CustomRule {
  type: keyof typeof customTypes
  name: string
  label: string
}
export interface RuleSnapshot {
  dataVersion: number
  count: number
  pack: PackRule[]
  anti: AntiRule[]
  versions: Record<RuleKind, RuleVersion>
  catalog: string
  custom: CustomRule[]
  warnings: string[]
}

export const ruleKinds = ['sdk', 'pack', 'anti'] as const
export type RuleKind = (typeof ruleKinds)[number]
export const sourceNames = { sdk: 'SDK 识别', pack: '加固检测', anti: '安全特征', custom: '自定义规则' }
export const sdkTypes = {
  0: '原生库',
  1: 'Service',
  2: 'Activity',
  3: 'Receiver',
  4: 'Provider',
  9: 'Intent Action'
}
export const antiTypes = { root: 'ROOT', emulator: '模拟器', debug: '反调试', proxy: '代理与 VPN' }
export type AntiType = keyof typeof antiTypes
export interface AntiRule {
  category: AntiType
  pattern: string
  description: string
}
export const packTypes = {
  sopath: '完整路径',
  soname: '库名',
  other: '文件特征',
  soregex: '路径正则',
  jclass: 'DEX 字符串'
}
export type PackRule = { label: string } & Record<keyof typeof packTypes, string[]>
export interface RuleVersion {
  version: number
  revision: string
}
export interface RuleInfo extends RuleVersion {
  kind: RuleKind
  count: number
  builtin: boolean
  previous?: number
  rows: { name: string; label: string; type: string }[]
}
export interface RuleCenter {
  sets: RuleInfo[]
  custom: CustomRule[]
  customId: string
  warnings: string[]
}
export type RuleCommand =
  | { op: 'list' }
  | { op: 'schedule'; interval: Interval }
  | { op: 'status' }
  | { op: 'check' | 'update' | 'rollback' | 'reset'; kind: RuleKind }
  | { op: 'export' | 'import'; kind: RuleKind | 'custom' }
  | { op: 'save'; rules: CustomRule[]; customId: string }
export interface RuleResponse {
  status?: CheckStatus
  center?: RuleCenter
  available?: RuleVersion
  message?: string
  error?: string
  changed?: boolean
}

export const customTypes = {
  ...sdkTypes,
  10: '加固 · 完整路径',
  11: '加固 · 库名',
  12: '加固 · 文件片段',
  13: '加固 · DEX 字符串',
  20: '安全 · ROOT',
  21: '安全 · 模拟器',
  22: '安全 · 反调试',
  23: '安全 · 代理与 VPN'
}
export const customAnti = { 20: 'root', 21: 'emulator', 22: 'debug', 23: 'proxy' } as const
export const customPack = { 10: 'sopath', 11: 'soname', 12: 'other', 13: 'jclass' } as const
export const intervals = { off: '关闭', startup: '启动时', daily: '每天', weekly: '每周' }
export type Interval = keyof typeof intervals
export type CheckStatus = {
  interval: Interval
  last: number
  updates: Partial<Record<RuleKind, RuleVersion>>
  failed: RuleKind[]
}

export function projectUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value)) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url.href
  } catch {
    return
  }
}
