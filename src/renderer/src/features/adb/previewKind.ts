export type PreviewFormat = 'XML' | 'JSON'

export function previewFormat(path: string, text: string): PreviewFormat | undefined {
  if (/\.xml$/i.test(path)) return 'XML'
  if (/\.json$/i.test(path)) return 'JSON'
  if (/\.(?:log|html?|xhtml|jsonl|ndjson)$/i.test(path) || text.length > 100000) return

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
  if (!source.startsWith('<')) return
  const root = source.replace(/^(?:(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->)\s*)+/, '')
  const name = /^<([\p{L}_:][\p{L}\p{N}_.:-]*)(?=[\s/>])/u.exec(root)?.[1]
  if (name && !/^html$/i.test(name) && (root.endsWith('/>') || root.endsWith('</' + name + '>'))) return 'XML'
}
