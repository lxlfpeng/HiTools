import { regexHits, type Hit } from './log'
self.onmessage = ({ data }: { data: { pattern: string; highlight: string; batch: [number, string][] } }) => {
  try {
    const regex = data.pattern ? new RegExp(data.pattern, 'gi') : null
    const highlights: string[] = data.highlight
      ? JSON.parse(data.highlight).map((s: string) => s.toLowerCase())
      : []
    const result: [number, Hit[]][] = []
    for (const [id, text] of data.batch) {
      if (!regex) {
        const lower = text.toLowerCase()
        if (highlights.some((term) => lower.includes(term))) result.push([id, []])
        continue
      }
      const hits = regexHits(text, regex)
      if (hits.length) result.push([id, hits])
    }
    self.postMessage({ result })
  } catch {
    self.postMessage({ error: '正则表达式无效，请检查括号和转义符' })
  }
}
