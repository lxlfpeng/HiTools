export const algorithms = ['MD5', 'SHA-1', 'SHA-256', 'SHA-512'] as const
export const previewLimit = 120
export const historyPageSize = 50

export interface Digests {
  name: string
  bytes: number
  values: Record<string, string>
  historyFailed?: boolean
}

export type HashFilter = 'all' | 'text' | 'file'
export type HashSource =
  { kind: 'text'; preview: string; truncated: boolean } | { kind: 'file'; path: string; modified: number }
export type HashRecord = Digests &
  HashSource & {
    id: number
    created: number
    status?: 'available' | 'missing' | 'changed' | 'unavailable'
  }
export interface HistoryPage {
  rows: HashRecord[]
  total: number
  page: number
}
export type HistoryAction = { action: 'delete'; id: number } | { action: 'clear'; filter: HashFilter }
