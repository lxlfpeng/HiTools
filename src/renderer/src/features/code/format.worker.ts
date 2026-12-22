import { formatCode } from './format'

self.onmessage = async ({ data }) => {
  try {
    const value = await formatCode(data.language, data.text, data.indent, data.uppercase)
    if (data.maxLength && value.length > data.maxLength) throw Error('美化后的内容过大，已保留原文')
    self.postMessage({ value })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '格式化失败' })
  }
}
