export const photoSizeLimit = 64 * 1024 * 1024
export const photoTooLarge = '图片过大，请选择 64 MiB 以内的文件。'

export type PhotoSelection = { name: string; data: Uint8Array<ArrayBuffer> } | { error: string }
