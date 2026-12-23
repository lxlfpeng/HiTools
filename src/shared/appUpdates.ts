export interface AppRelease {
  version: string
  notes: string
  name: string
  size: number
  digest?: string
}
export interface UpdateState {
  checked: number
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'opening'
  release?: AppRelease
  percent?: number
  checkError?: string
  error?: string
  remind?: boolean
}
export type UpdateAction = 'status' | 'check' | 'later' | 'skip' | 'download' | 'cancel' | 'open' | 'releases'
export interface UpdateBridge {
  run(action: UpdateAction): Promise<UpdateState>
  listen(receive: (state: UpdateState) => void): () => void
}
