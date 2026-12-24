import type { Digests, HashFilter, HistoryAction, HistoryPage } from './hash'
export type Theme = 'light' | 'dark' | 'system'
export const paletteIds = ['blue', 'green', 'purple', 'orange', 'cyan'] as const
export type Palette = (typeof paletteIds)[number]
export interface Appearance {
  theme: Theme
  palette: Palette
}
export interface Settings extends Appearance {
  compact: boolean
  folded: string[]
  layout: 'grid' | 'list'
  trackRecent: boolean
  autoCheckUpdates: boolean
  statsCacheLimit: 0 | 100 | 200 | 500
  recent: string[]
}
export interface JsonFile {
  id: number
  name: string
}
export interface Desktop {
  storage: import('./storage').StorageBridge
  updates: import('./appUpdates').UpdateBridge
  compression: import('./compression').CompressionBridge
  http: import('./http').HttpBridge
  markdown: import('./markdown').MarkdownBridge
  onApkChecks: (fn: (status: import('./apk').CheckStatus) => void) => () => void
  manageApkRules: (cmd: import('./apk').RuleCommand) => Promise<import('./apk').RuleResponse>
  openApkProject: (url: string) => Promise<void>
  apkRules: () => Promise<import('./apk').RuleSnapshot>
  adb: import('./adb').AdbBridge
  chooseJson: () => Promise<JsonFile | undefined>
  readJson: (id: number) => Promise<string | undefined>
  cancelJson: (id: number) => void
  readSession: () => Promise<import('./session').Session | null>
  writeSession: (session: import('./session').Session | null | undefined, leaving: boolean) => boolean
  hashHistory: (filter: HashFilter, page: number) => Promise<HistoryPage>
  removeHashHistory: (command: HistoryAction) => Promise<void>
  chooseHash: () => Promise<string | undefined>
  hashes: (
    action: 'text' | 'cancel' | 'repeat',
    text?: string,
    ticket?: number | string
  ) => Promise<Digests | 'changed' | undefined>
  onHashProgress: (run: (data: { ticket: number; name: string; percent: number }) => void) => () => void
  copyText: (text: string) => Promise<void>
  pasteText: () => Promise<string>
  openText: () => Promise<{ text: string; name: string } | undefined>
  choosePhoto: () => Promise<import('./photo').PhotoSelection | undefined>
  exportQrPng: (action: 'copy' | 'save', data: Uint8Array) => Promise<boolean>
  saveText: (text: string, name: string) => Promise<boolean>
  onCommand: (run: (command: string) => void) => () => void
  platform: string
  load: () => Promise<{ version: string; preferences: Settings }>
  save: (preferences: Settings) => Promise<void>
  onSettings: (open: () => void) => () => void
}

function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((id) => typeof id === 'string' && /^[a-z0-9-]{1,48}$/.test(id)))].slice(
    0,
    256
  )
}

export function addRecent(previous: string[], id: string) {
  return [id, ...previous.filter((item) => item !== id)].slice(0, 10)
}

export function settings(input?: unknown): Settings {
  const data = input && typeof input === 'object' ? (input as Partial<Settings>) : {}
  return {
    theme: data.theme === 'dark' || data.theme === 'light' ? data.theme : 'system',
    palette: paletteIds.find((id) => id === data.palette) ?? 'blue',
    compact: data.compact === true,
    folded: ids(data.folded),
    layout: data.layout === 'list' ? 'list' : 'grid',
    trackRecent: data.trackRecent !== false,
    statsCacheLimit:
      data.statsCacheLimit === 100 || data.statsCacheLimit === 200 || data.statsCacheLimit === 500
        ? data.statsCacheLimit
        : 0,
    autoCheckUpdates: data.autoCheckUpdates !== false,
    recent: data.trackRecent === false ? [] : ids(data.recent).slice(0, 10)
  }
}
