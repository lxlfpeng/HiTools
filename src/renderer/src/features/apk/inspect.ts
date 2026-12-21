import type { packTypes, RuleSnapshot, AntiRule } from '../../../../shared/apk.ts'

export interface PackEvidence {
  label: string
  kind: keyof typeof packTypes
  pattern: string
  path: string
}
export interface Inspection {
  packHits: PackEvidence[]
  antiHits: (AntiRule & { path: string })[]
  dexCount: number
  partial: boolean
}
export function emptyInspection(): Inspection {
  return { packHits: [], antiHits: [], dexCount: 0, partial: false }
}

// Scan DEX in a single pass. Failure links preserve overlapping and suffix matches.
// A pattern is reported once per file, even if it occurs in many methods.
function byteMatcher(patterns: string[]) {
  const encoder = new TextEncoder()
  const nodes = [new Map<number, number>()]
  const matches: number[][] = [[]]
  const alphabet = new Set<number>()
  for (const [id, pattern] of patterns.entries()) {
    let state = 0
    for (const b of encoder.encode(pattern)) {
      alphabet.add(b)
      let next = nodes[state].get(b)
      if (next === undefined) {
        next = nodes.length
        if (next > 50000) throw Error('规则库过大')
        nodes[state].set(b, next)
        nodes.push(new Map())
        matches.push([])
      }
      state = next
    }
    matches[state].push(id)
  }
  const jump = new Uint16Array(nodes.length * 256)
  const failure = new Uint16Array(nodes.length)
  const queue = [0]
  for (const state of queue) {
    for (const b of alphabet) {
      const target = nodes[state].get(b)
      const miss = jump[failure[state] * 256 + b]
      jump[state * 256 + b] = target ?? miss
      if (target !== undefined) {
        queue.push(target)
        if (state) {
          failure[target] = miss
          matches[target].push(...matches[miss])
        }
      }
    }
  }
  return (bytes: Uint8Array) => {
    let state = 0
    const found = new Set<number>()
    for (let i = 0; i < bytes.length; i++) {
      state = jump[state * 256 + bytes[i]]
      if (matches[state].length) for (const id of matches[state]) found.add(id)
    }
    return found
  }
}

export function inspector({ pack, anti }: Pick<RuleSnapshot, 'pack' | 'anti'>) {
  const result = emptyInspection()
  const classes = pack.flatMap((rule) => rule.jclass.map((pattern) => ({ label: rule.label, pattern })))
  const scan = byteMatcher([...anti, ...classes].map((r) => r.pattern))
  const paths = pack.flatMap((rule) =>
    (['sopath', 'soname', 'other', 'soregex'] as const).flatMap((kind) =>
      rule[kind].map((pattern) => ({
        label: rule.label,
        kind,
        pattern,
        regex: kind === 'soregex' ? new RegExp(pattern) : null
      }))
    )
  )
  const seen = new Set<string>()
  const location = (source: string, path: string) => (source ? source + ' / ' + path : path)
  function addPack(hit: PackEvidence) {
    const id = JSON.stringify([hit.label, hit.path, hit.kind, hit.pattern])
    if (seen.has(id)) return
    if (result.packHits.length >= 3000) {
      result.partial = true
      return
    }
    seen.add(id)
    result.packHits.push(hit)
  }
  const parserProfile = {
    onEntry(source: string, path: string) {
      if (path.length > 4096) {
        result.partial = true
        return
      }
      for (const { label, kind, pattern, regex } of paths) {
        const hit = regex ? regex.test(path) : kind === 'sopath' ? path === pattern : path.includes(pattern)
        if (hit) addPack({ label, kind, pattern, path: location(source, path) })
      }
    },
    onDex(source: string, name: string, bytes: Uint8Array) {
      result.dexCount++
      const path = location(source, name)
      for (const id of scan(bytes)) {
        if (id < anti.length) {
          if (result.antiHits.length >= 3000) {
            result.partial = true
            continue
          }
          result.antiHits.push({ ...anti[id], path })
        } else addPack({ ...classes[id - anti.length], kind: 'jclass', path })
      }
    },
    onSkippedSplit() {
      result.partial = true
    }
  }
  return { parserProfile, result }
}
