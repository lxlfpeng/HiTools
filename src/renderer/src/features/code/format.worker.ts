import { formatCode } from './format'

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ value: await formatCode(data.language, data.text, data.indent, data.uppercase) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '格式化失败' })
  }
}
