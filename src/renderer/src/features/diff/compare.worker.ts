import { compareText } from './text'
import { compareJson } from './json'
import type { Side } from './model'

export type Comparison = ReturnType<typeof compareText> | ReturnType<typeof compareJson>
export type Response = { result: Comparison } | { side: Side; error: string; offset?: number }

self.onmessage = ({ data }) => {
  const { left, right, json, ignoreCase, trim, unordered } = data
  try {
    const result = json ? compareJson(left, right, unordered) : compareText(left, right, ignoreCase, trim)
    self.postMessage({ result })
  } catch (error) {
    const issue = error as Error & { side?: Side; offset?: number }
    self.postMessage({ error: issue.message, side: issue.side ?? 'left', offset: issue.offset })
  }
}
