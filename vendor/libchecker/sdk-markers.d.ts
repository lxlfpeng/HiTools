import type { ApkInfo, NativeLibrary, Component } from './apk.js'
export interface Marker {
  label: string
  detailKey: string
  matchSource: 'exact' | 'regex' | 'action'
  iconName: string
}
export function createSdkMarkerAnnotator(rules: unknown[]): (
  info: ApkInfo,
  resolveIconUrl: (name: string) => string
) => {
  nativeLibraries: (NativeLibrary & { sdk: Marker | null })[]
  components: Record<keyof ApkInfo['components'], (Component & { sdk: Marker | null })[]>
}
