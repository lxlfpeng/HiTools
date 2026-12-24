export type MarkdownEntry = { name: string; id: string; folder: boolean }
export type MarkdownFile = { name: string; id: string; text: string }
export type MarkdownImage = { path: string; data: Uint8Array }
export interface MarkdownBridge {
  chooseFolder(): Promise<MarkdownEntry | undefined>
  list(id: string): Promise<MarkdownEntry[]>
  open(id?: string): Promise<MarkdownFile | undefined>
  save(
    id: string | undefined,
    name: string,
    text: string,
    images: MarkdownImage[],
    as: boolean
  ): Promise<{ id: string; name: string } | undefined>
  image(id: string, path: string): Promise<string | undefined>
  collapse(id: string): void
  release(id: string): void
  discard(name: string): boolean
}
