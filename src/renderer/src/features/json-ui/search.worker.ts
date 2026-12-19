import { searchOffsets } from '../jsonScan'
self.onmessage = ({ data }) => {
  try {
    const { text, hasTree, query, sensitive, scope, index } = data
    self.postMessage(searchOffsets(text, hasTree, query, sensitive, scope, index))
  } catch (error) {
    self.postMessage({ total: 0, first: 0, page: [], error: String(error) })
  }
}
