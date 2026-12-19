import { transform } from '../formatJson'

self.onmessage = ({ data }) => {
  try {
    self.postMessage(transform(data.text, data.operation, true))
  } catch (error) {
    self.postMessage({ error: (error as Error).message })
  }
}
