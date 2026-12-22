export type Format = 'png' | 'jpeg' | 'webp'
export interface CompressionSettings {
  palette: boolean
  pngQuality: number
  jpegQuality: number
  webpLossless: boolean
  webpQuality: number
}
export const defaults: CompressionSettings = {
  palette: false,
  pngQuality: 85,
  jpegQuality: 82,
  webpLossless: true,
  webpQuality: 80
}
export interface ImageInfo {
  format: Format
  width: number
  height: number
  orientation?: number
  mode: string
}

export interface CompressionRow extends Partial<ImageInfo> {
  id: number
  name: string
  size?: number
  output?: number
  status: 'waiting' | 'running' | 'ready' | 'skipped' | 'failed' | 'cancelled'
  message?: string
  revision: number
}
export interface ExportReport {
  saved: number
  bytes: number
  errors: number[]
  name?: string
}
export interface CompressionBridge {
  choose: () => Promise<void>
  add: (file: File) => Promise<void>
  change: (settings: CompressionSettings) => Promise<void>
  action: (kind: 'cancel' | 'clear' | 'retry', id?: number) => Promise<void>
  preview: (
    id: number,
    revision: number
  ) => Promise<{ original: Uint8Array<ArrayBuffer>; result?: Uint8Array<ArrayBuffer> }>
  save: (ids: number[], single: boolean) => Promise<ExportReport | undefined>
  listen: (fn: (rows: CompressionRow[]) => void) => () => void
}
