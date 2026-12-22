import { SaxesParser } from 'saxes'
import { fileLanguage, type Language } from '../code/languages.ts'

export type PreviewFormat = Language | 'JSON'
export const previewLimit = 100_000

export function previewFormat(path: string, text: string): PreviewFormat | undefined {
  const language = fileLanguage(path)
  if (language) return language
  if (/\.json$/i.test(path)) return 'JSON'
  if (/\.(?:xhtml|jsonl|ndjson)$/i.test(path) || text.length > previewLimit) return

  // For generic text files, require a whole document, not just a log prefix.
  const source = text.trim()
  if ((source.startsWith('[') && source.endsWith(']')) || (source.startsWith('{') && source.endsWith('}'))) {
    try {
      JSON.parse(source)
      return 'JSON'
    } catch {
      return
    }
  }
  if (!source.startsWith('<') || !source.endsWith('>')) return
  // Mixed logs can contain multiple XML fragments or a tag followed by a message.
  try {
    const parser = new SaxesParser({ xmlns: true })
    let root = ''
    let doctype = false
    parser.on('doctype', () => {
      doctype = true
    })
    parser.on('opentag', (tag) => {
      root ||= tag.local
    })
    parser.write(source).close()
    if (!doctype && root.toLowerCase() !== 'html') return 'XML'
  } catch {
    return
  }
}
