import { inspector, emptyInspection, type Inspection } from './inspect.ts'
import { readAndroidPackageInfo, type ApkInfo } from '../../../../../vendor/libchecker/apk.js'
import { createSdkMarkerAnnotator, type Marker } from '../../../../../vendor/libchecker/sdk-markers.js'
import { isLibCheckerRule } from '../../../../../vendor/libchecker/contracts.js'
import { ruleTypes, type RuleSnapshot, type RuleType } from '../../../../shared/apk.ts'

const componentKinds = { activities: 2, services: 1, receivers: 3, providers: 4 } as const
interface Description {
  label: string
  team?: string
  description?: string
}
interface Catalog {
  rules: { type: number; name: string; isRegexRule: boolean }[]
  details: Record<string, { uuid: string; locales: Record<string, Description> }>
  icons: Record<string, string>
}
interface Sdk {
  name: string
  team?: string
  description?: string
  icon?: string
  source: '自定义' | 'LibChecker'
  evidence: string[]
}
export interface Analysis extends Omit<ApkInfo, 'nativeLibraries' | 'components'> {
  libraries: (ApkInfo['nativeLibraries'][number] & { sdkName?: string })[]
  components: (ApkInfo['components']['activities'][number] & { sdkName?: string })[]
  sdks: Sdk[]
  inspection: Inspection
  rules: Pick<RuleSnapshot, 'dataVersion' | 'count' | 'warnings' | 'versions'> & { customCount: number }
  abis: string[]
}
export function matchRules(info: ApkInfo, snapshot: RuleSnapshot, inspection = emptyInspection()): Analysis {
  const { catalog, custom, dataVersion, count, warnings } = snapshot
  const { rules, details, icons }: Catalog = JSON.parse(catalog)
  if (
    !Array.isArray(rules) ||
    rules.length !== count ||
    !rules.every((r) => isLibCheckerRule(r) && ruleTypes.includes(r.type as RuleType)) ||
    !details ||
    !icons
  )
    throw Error('规则库格式异常')
  const annotated = createSdkMarkerAnnotator(rules)(info, () => '')
  const extensions = new Map(custom.map((r) => [r.type + ':' + r.name, r.label]))
  const groups = new Map<string, Sdk>()

  // Official matches retain their evidence checks. Local exact rules only fill gaps.
  function identify(
    marker: Marker | null,
    type: RuleType,
    name: string,
    path: string,
    actions: string[] = []
  ) {
    const direct = extensions.get(type + ':' + name)
    const action =
      marker?.matchSource === 'action'
        ? actions.find((a) => marker.detailKey === '9::' + a)
        : !marker && !direct
          ? actions.find((a) => extensions.has('9:' + a))
          : undefined
    const fallback = direct ?? (action ? extensions.get('9:' + action) : undefined)
    const detail = marker && details[marker.detailKey]
    const locale = detail?.locales['zh-Hans'] ?? detail?.locales.en
    const label = locale?.label || marker?.label || fallback
    if (!label) return
    const id = marker ? 'lc:' + (detail?.uuid || marker.label) : 'local:' + label
    let sdk = groups.get(id)
    if (!sdk) {
      const svg = marker && icons[marker.iconName]
      sdk = {
        name: label,
        team: locale?.team,
        description: locale?.description,
        icon: svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : undefined,
        source: marker ? 'LibChecker' : '自定义',
        evidence: []
      }
      groups.set(id, sdk)
    }
    const kind =
      marker?.matchSource === 'regex'
        ? '正则'
        : marker?.matchSource === 'action' || action
          ? 'Action'
          : '精确'
    sdk.evidence.push([kind, path, action].filter(Boolean).join(' · '))
    return sdk.name
  }
  const libraries = annotated.nativeLibraries.map(({ sdk, ...lib }) => ({
    ...lib,
    sdkName: identify(sdk, 0, lib.name, lib.sourceEntry ? lib.sourceEntry + ' / ' + lib.path : lib.path)
  }))
  const components = (Object.keys(componentKinds) as (keyof typeof componentKinds)[]).flatMap((key) =>
    annotated.components[key].map(({ sdk, ...c }) => ({
      ...c,
      sdkName: identify(sdk, componentKinds[key], c.name, c.type + ' · ' + c.name, c.actions)
    }))
  )
  const sdks = [...groups.values()].sort(
    (a, b) => b.evidence.length - a.evidence.length || a.name.localeCompare(b.name, 'zh-CN')
  )
  return {
    appName: info.appName,
    packageName: info.packageName,
    icon: info.icon,
    versionName: info.versionName,
    versionCode: info.versionCode,
    minSdk: info.minSdk,
    targetSdk: info.targetSdk,
    compileSdk: info.compileSdk,
    signatures: info.signatures,
    buildFeatures: info.buildFeatures,
    archive: info.archive,
    libraries,
    components,
    sdks,
    abis: [...new Set(libraries.map((l) => l.abi))],
    permissions: [...new Set(info.permissions)].sort(),
    inspection,
    rules: { versions: snapshot.versions, dataVersion, count, customCount: custom.length, warnings }
  }
}
export async function analyze(bytes: ArrayBuffer | Uint8Array, rules: RuleSnapshot) {
  const { parserProfile, result } = inspector(rules)
  const info = await readAndroidPackageInfo(bytes, { maxExtractedBytes: 1024 * 1024 * 1024, parserProfile })
  return matchRules(info, rules, result)
}
