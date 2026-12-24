export type StorageGroup =
  'runtime' | 'database' | 'graphics' | 'temporary' | 'performance' | 'hash' | 'session' | 'other'
export interface StorageReport {
  bytes: Record<StorageGroup, number>
  partial: boolean
  unsafeRuntime: boolean
}
export interface StorageBridge {
  inspect: () => Promise<StorageReport>
  clearRuntime: () => Promise<void>
  downloads: () => Promise<void>
}
