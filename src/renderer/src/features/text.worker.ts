import { processText, stats } from './textOps'
self.onmessage = ({ data }) => {
  try {
    self.postMessage(
      data.stats
        ? stats(data.text)
        : processText(data.text, data.mode, data.index, data.reverse, data.links, data.numbers)
    )
  } catch {
    self.postMessage(null)
  }
}
