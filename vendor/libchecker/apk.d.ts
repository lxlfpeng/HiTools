// HiTools projection of the fields returned by the pinned parser.
export interface NativeLibrary {
  name: string
  path: string
  abi: string
  sourceEntry?: string
  size: number
  zipCompression: string
  zipAlignment?: number
  zip16kbAligned?: boolean
  elfPageSize?: number
  elf16kbAligned?: boolean
}
export interface Component {
  type: string
  name: string
  exported: boolean | null
  enabled: boolean | null
  permission: string | null
  process: string | null
  authorities: string | null
  targetActivity: string | null
  actions: string[]
}
export interface Certificate {
  schemes: string[]
  subject: string
  issuer: string
  serialNumber: { hex: string }
  validity: { notBefore: string; notAfter: string }
  publicKey: { algorithm: string; modulusSizeBits?: number }
  signatureAlgorithm: { name: string }
  fingerprints: { sha256: string; sha1: string; md5: string }
}
export interface ApkInfo {
  appName: string
  packageName: string
  icon: { dataUri?: string } | null
  versionName: string
  versionCode: string
  minSdk: string
  targetSdk: string
  compileSdk: string
  buildFeatures: {
    kotlinDetected: boolean
    kotlinVersion: string | null
    composeDetected: boolean
    composeVersion: string | null
    gradleVersion: string | null
    agpVersion: string | null
  }
  nativeLibraries: NativeLibrary[]
  components: Record<'activities' | 'services' | 'receivers' | 'providers', Component[]>
  signatures: { schemes: string[]; certificates: Certificate[]; warnings?: string[] }
  permissions: string[]
  archive?: { analyzedEntry: string; apkEntries: string[] }
}
export function parseAndroidManifest(bytes: Uint8Array): Pick<ApkInfo, 'components' | 'permissions'> & {
  packageName: string | null
  applicationLabel: string | null
  versionName: string | null
  versionCode: string | null
  minSdk: string | null
  targetSdk: string | null
  compileSdk: string | null
}
export function readAndroidPackageInfo(
  bytes: ArrayBuffer | Uint8Array,
  options: {
    maxExtractedBytes: number
    parserProfile?: {
      onEntry(source: string, path: string): void
      onDex(source: string, path: string, bytes: Uint8Array): void
      onSkippedSplit(): void
    }
  }
): Promise<ApkInfo>
