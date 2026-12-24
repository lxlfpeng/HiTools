import { parseAndroidManifest, type ApkInfo } from '../../../../../vendor/libchecker/apk.js'
import type { QuickFeatures } from '../../../../shared/adb'
import type { RuleSnapshot } from '../../../../shared/apk.ts'
import { compileInspector } from '../apk/inspect.ts'
import { quickRules } from './hardening.ts'

export function quickInspector(snapshot: RuleSnapshot) {
  const create = compileInspector(quickRules(snapshot))
  return (libraries: ApkInfo['nativeLibraries']) => {
    const { parserProfile, result } = create()
    for (const { path } of libraries) parserProfile.onEntry('', path)
    return result
  }
}

export function quickInfo({ id, manifest, libraries }: QuickFeatures): ApkInfo {
  const binary = atob(manifest)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  if (bytes.byteLength < 8 || new DataView(bytes.buffer).getUint32(4, true) !== bytes.byteLength)
    throw Error('清单大小不符')
  const m = parseAndroidManifest(bytes)
  if (m.packageName !== id) throw Error('安装包与所选应用不符')
  return {
    packageName: id,
    appName: m.applicationLabel || id,
    versionName: m.versionName || '',
    versionCode: m.versionCode || '',
    minSdk: m.minSdk || '',
    targetSdk: m.targetSdk || '',
    compileSdk: m.compileSdk || '',
    components: m.components,
    permissions: m.permissions,
    nativeLibraries: libraries.map((path) => ({
      path,
      name: path.slice(path.lastIndexOf('/') + 1),
      abi: path.split('/')[1],
      size: 0,
      zipCompression: ''
    })),
    icon: null,
    signatures: { schemes: [], certificates: [] },
    buildFeatures: {
      kotlinDetected: false,
      kotlinVersion: null,
      composeDetected: false,
      composeVersion: null,
      gradleVersion: null,
      agpVersion: null
    }
  }
}
