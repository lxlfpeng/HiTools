import type { PerfMeta, PerfView, Recording as PerfRecording } from './performance'
export interface Device {
  sessionId?: number
  transportId?: string
  serial: string
  state: string
  model: string
}
export interface DeviceInfo {
  hardware: string
  name: string
  version: string
  sdk: string
}
export type ManagerEvent = { kind: 'refresh' | 'closed' } | { kind: 'select'; serial: string }
export type DeviceList = { devices: Device[]; error?: string }
export interface Entry {
  name: string
  version?: string
  sourceVersion?: string
  dir: boolean
  bytes: number
  modified: number
  mode: number
  thumbnail?: string
}
export type FileTarget = Pick<Entry, 'name' | 'dir' | 'bytes' | 'version' | 'sourceVersion'>
export interface AppTools {
  permissions: { name: string; label: string; granted: boolean; fixed: boolean }[]
  activities: { name: string; enabled: boolean; allowed: boolean; permission?: string }[]
}
export interface InstallOptions {
  replace: boolean
  test: boolean
  downgrade: boolean
  split: boolean
}
export interface Package {
  id: string
  partial?: boolean
  key?: string
  label?: string
  icon?: string
  defaultIcon?: boolean
  system: boolean
  enabled: boolean
  // null means Android reports disabled but the vendor state could not be verified.
  frozen?: boolean | null
  version?: string
  installed?: number
  updated?: number
  minSdk?: number
  targetSdk?: number
  signature?: string
  apkSize?: number
  appSize?: number
  dataSize?: number
  cacheSize?: number
}
export interface ProcessRow {
  identity: string
  uid?: string
  pid: number
  user: string
  rss: number
  cpu?: number
  res?: string
  time: string
  name: string
  pkg?: string
}
export interface Sample {
  user?: string
  uptime: number
  total: number
  used: number
  level: number
  temperature: number
  voltage: number
  cpuTemperature?: number
  cpu: { id: string; total: number; idle: number; mhz?: number; load?: number }[]
  flips?: number
  flipTime?: number
  layerFrames?: { name: string; times: number[] }[]
  foreground: string
  frames?: number
}
export interface NativeTextStyle {
  type: string
  pkg: string
  id: string
  text: string
  bounds: string
  px?: number
  sp?: number
  textColor?: string
  backgroundColor?: string
}

export interface Capture {
  historyUrl?: string
  image: string
  display?: { width?: number; height?: number; rotation?: number; dpi?: number }
}
export interface RecordSettings {
  size: number
  bitrate: number
  seconds: number
  touches: boolean
}
interface CaptureInfo {
  serial: string
  createdAt: number
  saved: boolean
  fileName?: string
  url: string
  size: number
  width: number
  height: number
}
export interface Recording extends CaptureInfo {
  kind: 'video'
  warning?: string
  audio?: boolean
  sessionId?: number
  unverified: boolean
}
export type CaptureItem = Recording | (CaptureInfo & { kind: 'image' })
export type RecordEvent =
  | { state: 'restoreFailed'; serial: string }
  | { state: 'library'; clips: CaptureItem[] }
  | {
      id: string
      state: 'recording' | 'receiving'
      touchesUnavailable: boolean
    }
export interface QuickFeatures {
  id: string
  manifest: string
  libraries: string[]
  partial: boolean
}
export type QuickResult = QuickFeatures | { id: string; error: string }
export type AdbSource = { mode: 'auto' | 'bundled' | 'custom'; custom: string }
export type AdbProgram = {
  source: 'local' | 'bundled' | 'custom'
  path: string
  version: string
  protocol: number
}
export type QrPairProgress =
  { stage: 'waiting'; payload: string; expiresAt: number } | { stage: 'pairing' | 'connecting' }

export interface AdbResults {
  qrPair: { host: string; serial?: string }
  cancelQrPair: void
  devices: { path: string; devices: Device[] }
  openManager: void
  openCast: void
  openEmbedded: string
  refreshManager: void
  selectDevice: void
  deviceInfo: DeviceInfo
  wirelessMode: string
  adbSource: AdbSource
  browseAdb: string
  detectAdb: AdbProgram
  testAdb: AdbProgram & { count: number; online: number }
  saveAdb: { changed: boolean }
  connect: string
  disconnect: string
  openAdbCli: string
  restartAdb: string
  rootMode: string
  overview: import('./adbOverview').DeviceOverview
  key: string
  font: string
  quickSetting: string
  ports: string[]
  mapPort: string
  unmapPort: string
  files: { rows: Entry[]; partial: boolean }
  mkdir: string
  rename: string
  delete: string
  preview: { text?: string; image?: string }
  media: string
  closeMedia: string
  openFile: string
  pullFolder: string
  transfers: Transfer[]
  revealDownload: string
  push: string
  pull: string
  apps: { user: string; rows: Package[] }
  scanApps: {
    user: string
    deviceKey: string
    sessionId: number
    rows: Pick<Package, 'id' | 'system' | 'label' | 'version' | 'key' | 'icon'>[]
  }
  scanCheck: string
  scanFeatures: QuickResult[]
  processApps: { user: string; rows: Package[] }
  appUser: string
  app: Package | null
  appInfo: string
  appTools: AppTools
  grantPermission: AppTools
  revokePermission: AppTools
  startActivity: string
  appSettings: string
  deepLink: string
  install: string | PackageResult
  launch: string
  thaw: string
  processInfo: {
    threads?: number
    parent?: number
    state?: string
    path?: string
    canLaunch: boolean
    canEnd: boolean
  }
  launchProcess: string
  restartProcess: string
  endProcess: string
  stopProcess: string
  stop: string
  enable: string
  disable: string
  clear: string
  uninstall: string
  exportApk: string
  logForeground: { user?: string; pkg: string }
  processes: { user: string; rows: ProcessRow[]; packageRevision: number; uids?: Record<string, string> }
  sample: Sample
  perfControl: PerfView
  perfHistory: PerfMeta[]
  perfRead: PerfRecording
  perfRemove: string
  layout: string
  textStyle: NativeTextStyle | null
  screenshot: Capture
  recordings: Recording[]
  captureHistory: CaptureItem[]
  saveCapture: string
  revealCapture: void
  recordScreen: Recording
  stopRecording: void
  saveRecording: string
  savePng: string
  copyPng: string
  clearLogs: string
}
export type AdbAction = keyof AdbResults
export type StreamKind = 'shell' | 'logcat'
export interface LogcatEntry {
  uid?: string
  seconds: number
  nanos: number
  pid: string
  tid: string
  level: string
  tag: string
  message: string
}
export interface AdbStream {
  entries?: LogcatEntry[]
  id: string
  text: string
  ended?: boolean
}
export interface Transfer {
  serial: string
  id: string
  type: '上传' | '下载'
  source: string
  destination: string
  started: number
  ended?: number
  size?: number
  done: number
  status: '传输中' | '完成' | '失败' | '已取消'
}
export type PackageAction = 'launch' | 'stop' | 'disable' | 'enable' | 'clear' | 'exportApk' | 'uninstall'
export interface PackageResult {
  interrupted?: boolean
  summary: string
  completed: string[]
  failures: string[]
}
export interface InstalledApp {
  origin?: 'stats'
  serial: string
  sessionId: number
  user: string
  pkg: string
}
export interface ApkChunk {
  name: string
  size: number
  bytes: Uint8Array<ArrayBuffer>
}
export interface AdbBridge {
  onPerf: (receive: (serial: string, session: number, state: PerfView) => void) => () => void
  castInspect: <K extends 'layout' | 'display' | 'sample'>(
    kind: K,
    scope?: string
  ) => Promise<{ layout: string; display: Capture['display']; sample: Sample }[K]>
  castSettings: (scope?: string) => Promise<import('./screencast').CastSettings & { pinned: boolean }>
  castPin: (pinned: boolean) => Promise<boolean>
  castInstall: (files: File[], scope?: string) => Promise<AdbResults['install']>
  onCastInstalled: (receive: (serial: string) => void) => () => void
  castMedia: (
    action: 'png' | 'record' | 'stop' | 'loadActions' | 'saveActions',
    data?: string,
    scope?: string
  ) => Promise<string>
  castWindow: (action: 'full' | 'exit' | 'portrait' | 'landscape' | 'close', scope?: string) => void
  onCastFullscreen: (receive: (full: boolean) => void) => () => void
  readApk: (id: string, source?: InstalledApp) => Promise<ApkChunk>
  cancelApk: (id: string) => void
  onApkProgress: (receive: (id: string, stage: string) => void) => () => void
  onAppearance: (receive: (appearance: import('./settings').Appearance) => void) => () => void
  onManager: (receive: (event: ManagerEvent) => void) => () => void
  onQrPair: (receive: (id: string, progress: QrPairProgress) => void) => () => void
  onDevices: (receive: (list: DeviceList) => void) => () => void
  runFiles: (
    serial: string,
    action: 'download' | 'delete',
    path: string,
    files: FileTarget[]
  ) => Promise<string | null>
  runPackages: (
    serial: string,
    user: string,
    action: PackageAction,
    ids: string[]
  ) => Promise<PackageResult | null>
  installDrop: (
    serial: string,
    user: string,
    files: File[],
    options?: InstallOptions
  ) => Promise<AdbResults['install']>
  onPackageUpdate: (
    receive: (change: { serial: string; user: string; id: string; app: Package | null }) => void
  ) => () => void
  onPackageProgress: (
    receive: (data: {
      serial: string
      user: string
      operation: string
      name: string
      index: number
      total: number
    }) => void
  ) => () => void
  onAppsBatch: (
    receive: (batch: AdbResults['apps'] & { serial: string; requestId: string }) => void
  ) => () => void
  uploadDrop: (serial: string, folder: string, files: File[]) => Promise<string>
  onRecording: (receive: (event: RecordEvent) => void) => () => void
  onTransfer: (receive: (data: Transfer) => void) => () => void
  run: <K extends AdbAction>(
    serial: string,
    action: K,
    arg?: string,
    value?: string,
    listedVersion?: string
  ) => Promise<AdbResults[K]>
  start: (serial: string, kind: StreamKind, id: string, since?: string) => void
  resize: (id: string, cols: number, rows: number) => void
  input: (id: string, text: string) => void
  stop: (id: string) => void
  subscribe: (receive: (data: AdbStream) => void) => () => void
}
