export interface Device {
  serial: string
  state: string
  model: string
}
export interface Entry {
  name: string
  dir: boolean
  bytes: number
  modified: number
}
export interface Package {
  id: string
  label?: string
  icon?: string
  system: boolean
  enabled: boolean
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
  pid: number
  user: string
  rss: number
  time: string
  name: string
  pkg?: string
}
export interface Sample {
  uptime: number
  total: number
  used: number
  level: number
  temperature: number
  voltage: number
  cpu: { id: string; total: number; idle: number; mhz?: number }[]
  foreground: string
  frames?: number
}
export interface Capture {
  image: string
  xml?: string
}
export interface AdbResults {
  devices: { path: string; devices: Device[] }
  choose: boolean
  connect: string
  disconnect: string
  overview: Record<string, string>
  key: string
  font: string
  ports: string[]
  mapPort: string
  unmapPort: string
  files: { rows: Entry[]; partial: boolean }
  mkdir: string
  rename: string
  delete: string
  preview: { text?: string; image?: string }
  push: string
  pull: string
  apps: { user: string; rows: Package[] }
  appInfo: string
  install: string
  launch: string
  stopProcess: string
  stop: string
  enable: string
  disable: string
  clear: string
  uninstall: string
  exportApk: string
  processes: { user: string; rows: ProcessRow[] }
  sample: Sample
  layout: Capture
  screenshot: Capture
  savePng: string
  clearLogs: string
}
export type AdbAction = keyof AdbResults
export type StreamKind = 'shell' | 'logcat'
export interface AdbStream {
  id: string
  text: string
  ended?: boolean
}
export interface AdbBridge {
  run: <K extends AdbAction>(
    serial: string,
    action: K,
    arg?: string,
    value?: string
  ) => Promise<AdbResults[K]>
  start: (serial: string, kind: StreamKind, id: string) => void
  input: (id: string, text: string) => void
  stop: (id: string) => void
  subscribe: (receive: (data: AdbStream) => void) => () => void
}
