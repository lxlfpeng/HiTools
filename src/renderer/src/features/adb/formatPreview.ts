import { formatXml } from '../formatXml.ts'
import { transform, writeJson } from '../formatJson.ts'
import type { PreviewFormat } from './previewKind'

export function formatPreview(text: string, format: PreviewFormat) {
  const source = text.replace(/^\uFEFF/, '')
  const parts: string[] = []
  let remaining = 2_000_000
  function write(part: string) {
    if (part.length > remaining) throw Error('美化后的内容过大，已保留原文')
    remaining -= part.length
    parts.push(part)
  }
  if (format === 'XML') formatXml(source, write)
  else {
    try {
      const { root } = transform(source, 'preview')
      writeJson(root!, 2, write)
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e
      const location = e.message.match(/第 \d+ 行，第 \d+ 列$/)?.[0]
      const message = e.message.startsWith('JSON 嵌套层数过多')
        ? 'JSON 嵌套过深（最多 255 层）'
        : e.message.startsWith('同一对象中有重复的键')
          ? 'JSON 中存在重复的键'
          : 'JSON 格式有误'
      throw Error(message + (location ? '（' + location + '）' : '') + '，已保留原文')
    }
  }
  return parts.join('')
}
