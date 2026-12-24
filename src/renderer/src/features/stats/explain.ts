import { sdkSummaries } from './summaries.ts'
import { projectUrl } from '../../../../shared/apk.ts'
import { permissionInfo } from './permissions.ts'
import type { Dimension, Group, Summary } from './model.ts'
import { packDescription, packVendor } from './hardening.ts'

interface Locale {
  team?: string
  description?: string
  source?: string
}
export type Details = Record<string, { locales: Record<string, Locale> }>
export interface Explanation {
  meta: string
  text: string
  link?: string
  risk?: string
  summary?: string
  addRule?: boolean
}
const security: Record<string, string> = {
  ROOT: '应用代码包含与设备 Root 环境有关的字符串，可能用于检查系统权限或运行环境。',
  模拟器: '应用代码包含模拟器相关的设备或环境标识，可能用于区分虚拟设备与真机。',
  反调试: '应用代码包含调试器或调试状态相关的字符串，可能用于检查运行时调试环境。',
  '代理与 VPN': '应用代码包含代理或 VPN 相关字符串，可能用于检查网络环境。'
}
export function packExamples(data: Summary, vendor?: string) {
  return data.pack
    .filter((label) => !vendor || packVendor(label) === vendor)
    .flatMap((label) => (data.detectionNotes?.get('pack:' + label) ?? []).map((note) => label + ' · ' + note))
}
function detection(kind: 'pack' | 'security', group: Group): Explanation {
  const examples = new Set<string>()
  let missing = 0
  for (const app of group.apps) {
    const notes =
      kind === 'pack' && app.data
        ? packExamples(app.data, group.id)
        : app.data?.detectionNotes?.get('security:' + group.name)
    if (!notes?.length || (kind === 'pack' && !app.data?.packConfidence)) missing++
    for (const note of notes ?? []) {
      if (examples.size === 3) break
      examples.add(note)
    }
  }
  const text =
    kind === 'security'
      ? (security[group.name] ?? '应用代码包含相关环境特征。') + ' 静态命中无法确认应用实际执行了检测。'
      : packDescription(group.name) + ' 单条特征可能误报，点击应用可核对证据。'
  return {
    meta:
      kind === 'security'
        ? '安全特征 · DEX 字符串'
        : '命中规则 · ' +
          [
            ...new Set(
              group.apps.flatMap(
                (app) => app.data?.pack.filter((label) => packVendor(label) === group.id) ?? []
              )
            )
          ].join('、'),
    text:
      (missing ? missing + ' 个应用的证据不完整，请在应用详情中点击「重新分析此应用」。\n' : '') +
      text +
      (examples.size ? '\n命中示例\n' + [...examples].join('\n') : '')
  }
}
const unknown = {
  meta: '未识别库',
  text: '当前规则未识别此原生库。仅凭文件名无法确定用途，确认所属 SDK 后可添加本地规则。',
  addRule: true
}

export function explain(kind: Dimension, group: Group, details: Details): Explanation {
  if (kind === 'unknown') return unknown
  if (kind === 'permission') {
    const p = permissionInfo(group.name)
    return { meta: p.name + ' · ' + p.protection, risk: p.risk, text: p.description }
  }
  if (kind === 'security' || kind === 'pack') return detection(kind, group)
  const refs = group.apps.map((a) => a.data!.references)
  const id = kind === 'sdk' ? group.id : refs[0].native.get(group.name)?.id
  if (kind === 'native' && refs.some((r) => r.native.get(group.name)?.id !== id))
    return {
      meta: '归属不一致',
      text: '不同应用中同名库的识别结果不同，无法确定统一归属。请进入具体应用查看。'
    }
  if (!id) return unknown
  const sdk = group.apps[0].data!.identities.find((s) => s.id === id)
  const local = id.startsWith('local:')
  const keys = new Set(refs.map((r) => (kind === 'native' ? r.native.get(group.name)?.key : r.sdk.get(id))))
  const locales = [...keys].flatMap((k) => (k && details[k] ? [details[k].locales] : []))
  const field = (key: keyof Locale) => {
    for (const lang of ['zh-Hans', 'en'])
      for (const l of locales) {
        const value = l[lang]?.[key]
        if (typeof value === 'string' && value.trim()) return value.trim()
      }
  }
  const meta = [
    kind === 'native' && sdk?.name,
    sdk?.category,
    field('team'),
    group.aliases?.length && '别名 ' + group.aliases.join('、')
  ]
    .filter(Boolean)
    .join(' · ')
  return {
    meta,
    summary: id.startsWith('lc:') ? sdkSummaries.get(id.slice(3)) : undefined,
    text: field('description') || (local ? '由本地自定义规则识别，暂无更多说明。' : '当前规则库暂无说明。'),
    link: projectUrl(field('source'))
  }
}
