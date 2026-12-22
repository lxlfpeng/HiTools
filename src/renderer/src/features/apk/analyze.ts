import { sdkIdentities, type SdkIdentity } from './sdkIdentity.ts'
import { groupEvidence, compileInspector, emptyInspection, type Inspection } from './inspect.ts'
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
interface Sdk extends SdkIdentity {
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
  references: { sdk: Map<string, string>; native: Map<string, { id: string; key?: string }> }
  iconNames: { sdk: Map<string, string>; native: Map<string, string> }
  packGroups: ReturnType<typeof groupEvidence>
  frameworks: string[]
  inspection: Inspection
  rules: Pick<RuleSnapshot, 'dataVersion' | 'count' | 'warnings' | 'versions'> & { customCount: number }
  abis: string[]
}
export function matchRules(info: ApkInfo, snapshot: RuleSnapshot, inspection = emptyInspection()): Analysis {
  return createMatcher(snapshot)(info, inspection)
}

// Batch scans compile the catalog once per rule snapshot.
export function createMatcher(snapshot: RuleSnapshot) {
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
  const extensions = new Map(custom.map((r) => [r.type + ':' + r.name, r.label]))
  const annotate = createSdkMarkerAnnotator(rules)
  const identityFor = sdkIdentities(details)
  return (info: ApkInfo, inspection = emptyInspection()): Analysis => {
    const annotated = annotate(info, () => '')
    const groups = new Map<string, Sdk>()
    const references: Analysis['references'] = { sdk: new Map(), native: new Map() }
    const iconNames = { sdk: new Map<string, string>(), native: new Map<string, string>() }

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
      const zh = detail?.locales['zh-Hans']
      const en = detail?.locales.en
      const label = zh?.label?.trim() || en?.label?.trim() || marker?.label || fallback
      if (!label) return
      const identity = identityFor(label, detail?.uuid, !marker)
      const { id } = identity
      if (type === 0) references.native.set(name, { id, key: marker?.detailKey })
      if (
        marker &&
        detail &&
        (!references.sdk.has(id) ||
          (!details[references.sdk.get(id)!]?.locales['zh-Hans']?.description &&
            detail.locales['zh-Hans']?.description))
      )
        references.sdk.set(id, marker.detailKey)
      // Keep the verified marker, including regex and context-dependent matches.
      const icon = marker?.iconName
      if (icon && icon !== 'ic_sdk_placeholder' && typeof icons[icon] === 'string') {
        if (!iconNames.sdk.has(id)) iconNames.sdk.set(id, icon)
        if (type === 0) iconNames.native.set(name, icon)
      }
      let sdk = groups.get(id)
      if (!sdk) {
        const svg = marker && icons[marker.iconName]
        sdk = {
          ...identity,
          team: zh?.team?.trim() || en?.team?.trim(),
          description: zh?.description?.trim() || en?.description?.trim(),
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
    const names = new Set(libraries.map((l) => l.name))
    const frameworks: string[] = []
    if (info.buildFeatures?.composeDetected) frameworks.push('Jetpack Compose')
    if (names.has('libflutter.so') && names.has('libapp.so')) frameworks.push('Flutter')
    if (names.has('libunity.so') && (names.has('libil2cpp.so') || names.has('libmain.so')))
      frameworks.push('Unity')
    if (names.has('libreactnative.so') || names.has('libreactnativejni.so')) frameworks.push('React Native')
    return {
      packGroups: groupEvidence(inspection.packHits),
      frameworks,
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
      iconNames,
      references,
      abis: [...new Set(libraries.map((l) => l.abi))],
      permissions: [...new Set(info.permissions)].sort(),
      inspection,
      rules: { versions: snapshot.versions, dataVersion, count, customCount: custom.length, warnings }
    }
  }
}
export async function parseApk(
  bytes: ArrayBuffer | Uint8Array,
  createInspection: ReturnType<typeof compileInspector>
) {
  const { parserProfile, result } = createInspection()
  const info = await readAndroidPackageInfo(bytes, { maxExtractedBytes: 1024 * 1024 * 1024, parserProfile })
  return { info, inspection: result }
}

export async function analyze(bytes: ArrayBuffer | Uint8Array, rules: RuleSnapshot) {
  const { info, inspection } = await parseApk(bytes, compileInspector(rules))
  return matchRules(info, rules, inspection)
}
