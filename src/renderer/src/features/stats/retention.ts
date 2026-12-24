export interface CacheEntry {
  key: IDBValidKey
  written: number
  bytes: number
}

export function evictions(entries: CacheEntry[], now: number, budget: number) {
  const cutoff = now - 30 * 86400000
  const remove: IDBValidKey[] = []
  for (const entry of entries.sort((a, b) => b.written - a.written)) {
    if (entry.written <= cutoff || entry.bytes > budget) remove.push(entry.key)
    else budget -= entry.bytes
  }
  return remove
}

// Approximate logical payload, including maps that JSON normally omits.
// IndexedDB's physical size also reflects compression, indices and free pages.
export function payloadSize(value: unknown) {
  const text = JSON.stringify(value, (_, v) => (v instanceof Map || v instanceof Set ? Array.from(v) : v))
  return new TextEncoder().encode(text).length
}
