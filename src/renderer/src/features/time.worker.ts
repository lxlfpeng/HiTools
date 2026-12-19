import { convertBatch, batchText } from './timeOps'
self.onmessage = ({ data }) => {
  const rows = convertBatch(data)
  self.postMessage({ rows, copy: batchText(rows), errors: rows.filter((r) => r.error).length })
}
