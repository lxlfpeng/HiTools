import { transform } from '../formatJson'

self.onmessage = ({ data }) => {
  try {
    const result = transform(data.text, data.operation, true)
    // Rebuilding a discarded preview does not need another copy of the source text.
    self.postMessage(data.operation === 'preview' ? { root: result.root } : result)
  } catch (error) {
    self.postMessage({ error: (error as Error).message })
  }
}
