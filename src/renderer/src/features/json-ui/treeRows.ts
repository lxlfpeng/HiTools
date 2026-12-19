import { useLayoutEffect, useRef, useState } from 'react'
import type { JsonNode } from '../formatJson'

type Row = { node: JsonNode; level: number }
export const rowHeight = 19

// Yield between batches, including for very wide arrays. Only publish a complete
// snapshot so that a cancelled expansion never leaks partial rows into the tree.
function* walk(node: JsonNode, level: number, open: Set<number>, expand?: JsonNode): Generator<Row> {
  if (expand && node.children.length && node.from >= expand.from && node.to <= expand.to) open.add(node.from)
  yield { node, level }
  if (open.has(node.from)) for (const child of node.children) yield* walk(child, level + 1, open, expand)
}
export function useTreeRows(root: JsonNode) {
  const channel = useRef<MessageChannel | null>(null)
  function stop() {
    channel.current?.port1.close()
    channel.current?.port2.close()
    channel.current = null
  }
  const [tree, setTree] = useState<{ rows: Row[]; open: Set<number> }>({ rows: [], open: new Set() })
  function rebuild(open: Set<number>, expand?: JsonNode) {
    stop()
    const rows: Row[] = []
    const iterator = walk(root, 0, open, expand)
    function batch() {
      const deadline = performance.now() + 8
      for (let n = 0; n < 512 && performance.now() < deadline; n++) {
        const next = iterator.next()
        if (next.done) {
          stop()
          setTree({ open, rows })
          return
        }
        rows.push(next.value)
      }
      // A new task keeps input responsive without nested timer throttling.
      if (!channel.current) {
        channel.current = new MessageChannel()
        channel.current.port1.onmessage = batch
      }
      channel.current.port2.postMessage(null)
    }
    batch()
  }
  useLayoutEffect(() => {
    setTree({ rows: [], open: new Set() })
    rebuild(new Set([root.from]))
    return stop
  }, [root])
  return { ...tree, rebuild }
}

// Rows are in source order, including after expanding nested collections.
export function rowIndex(rows: Row[], node?: JsonNode) {
  if (!node) return -1
  let low = 0,
    high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (rows[mid].node.from < node.from) low = mid + 1
    else high = mid
  }
  return rows[low]?.node === node ? low : -1
}
