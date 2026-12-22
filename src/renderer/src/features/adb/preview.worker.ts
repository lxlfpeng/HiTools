import { formatPreview } from './formatPreview'

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ value: formatPreview(data.text, data.format) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '无法美化，已保留原文' })
  }
}
