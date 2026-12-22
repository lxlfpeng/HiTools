import {
  customAnti,
  customPack,
  type packTypes,
  type RuleSnapshot,
  type AntiRule,
  type PackRule
} from '../../../../shared/apk.ts'

type Source = 'ApkCheckPack' | '自定义'
export interface PackEvidence {
  source: Source
  label: string
  kind: keyof typeof packTypes
  pattern: string
  path: string
}
export interface Inspection {
  packHits: PackEvidence[]
  antiHits: (AntiRule & { path: string; source: Source })[]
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
        if (next > 65535) throw Error('规则库过大')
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
  const terminal = Uint8Array.from(matches, (m) => Number(m.length !== 0))
  return (bytes: Uint8Array) => {
    const reported = terminal.slice()
    let state = 0
    const found = new Set<number>()
    for (let i = 0; i < bytes.length; i++) {
      state = jump[(state << 8) | bytes[i]]
      if (reported[state]) {
        reported[state] = 0
        for (const id of matches[state]) found.add(id)
      }
    }
    return found
  }
}

type InspectionRules = Pick<RuleSnapshot, 'pack' | 'anti'> & Partial<Pick<RuleSnapshot, 'custom'>>

export function inspector(snapshot: InspectionRules) {
  return compileInspector(snapshot)()
}

// Share the compiled patterns across a batch, but never share hits between APKs.
export function compileInspector(snapshot: InspectionRules) {
  const official = 'ApkCheckPack' as const
  const pack: (PackRule & { source: Source })[] = snapshot.pack.map((r) => ({ ...r, source: official }))
  const anti: (AntiRule & { source: Source })[] = snapshot.anti.map((r) => ({ ...r, source: official }))
  for (const { type, label, name } of snapshot.custom ?? []) {
    if (Object.hasOwn(customAnti, type))
      anti.push({
        source: '自定义',
        category: customAnti[type as keyof typeof customAnti],
        description: label,
        pattern: name
      })
    if (Object.hasOwn(customPack, type)) {
      const row: PackRule & { source: Source } = {
        source: '自定义',
        label,
        sopath: [],
        soname: [],
        other: [],
        soregex: [],
        jclass: []
      }
      row[customPack[type as keyof typeof customPack]].push(name)
      pack.push(row)
    }
  }
  const classes = pack.flatMap((rule) =>
    rule.jclass.map((pattern) => ({ label: rule.label, source: rule.source, pattern }))
  )
  const scan = byteMatcher([...anti, ...classes].map((r) => r.pattern))
  const paths = pack.flatMap((rule) =>
    (['sopath', 'soname', 'other', 'soregex'] as const).flatMap((kind) =>
      rule[kind].map((pattern) => ({
        label: rule.label,
        source: rule.source,
        kind,
        pattern,
        regex: kind === 'soregex' ? new RegExp(pattern) : null
      }))
    )
  )
  return () => {
    const result = emptyInspection()
    const seen = new Set<string>()
    const location = (source: string, path: string) => (source ? source + ' / ' + path : path)
    function addPack(hit: PackEvidence) {
      const id = JSON.stringify([hit.source, hit.label, hit.path, hit.kind, hit.pattern])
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
        for (const { label, source: origin, kind, pattern, regex } of paths) {
          const hit = regex
            ? regex.test(path)
            : kind === 'sopath'
              ? path === pattern
              : origin === '自定义' && kind === 'soname'
                ? path.slice(path.lastIndexOf('/') + 1) === pattern
                : path.includes(pattern)
          if (hit) addPack({ label, source: origin, kind, pattern, path: location(source, path) })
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
}

interface Evidence {
  paths: string[]
  patterns: string[]
  kinds: PackEvidence['kind'][]
}
export function groupEvidence(hits: PackEvidence[]) {
  const groups = new Map<string, { label: string; source: Source; items: Map<string, Evidence> }>()
  for (const { label, source, kind, pattern, path } of hits) {
    const id = source + ':' + label
    const g = groups.get(id) ?? { label, source, items: new Map<string, Evidence>() }
    groups.set(id, g)
    // Multiple ABIs, split copies and overlapping path rules describe the same file.
    const key = kind === 'jclass' ? 'dex:' + pattern : 'file:' + path.slice(path.lastIndexOf('/') + 1)
    const e: Evidence = g.items.get(key) ?? { paths: [], patterns: [], kinds: [] }
    if (!e.paths.includes(path)) e.paths.push(path)
    if (!e.patterns.includes(pattern)) e.patterns.push(pattern)
    if (!e.kinds.includes(kind)) e.kinds.push(kind)
    g.items.set(key, e)
  }
  return [...groups.values()]
    .map(({ label, source, items }) => {
      const evidence = [...items.values()]
      // If one pattern explains every file, repetitions alone add no confidence.
      const common = new Set(evidence[0].patterns)
      for (const e of evidence.slice(1)) {
        for (const p of common) if (!e.patterns.includes(p)) common.delete(p)
        if (!common.size) break
      }
      const corroborated = common.size === 0
      const confidence =
        source === 'ApkCheckPack' && label === 'XAPK内嵌' ? '打包格式' : corroborated ? '较高' : '疑似'
      return { label, source, confidence, evidence }
    })
    .sort(
      (a, b) =>
        Number(b.confidence === '较高') - Number(a.confidence === '较高') ||
        b.evidence.length - a.evidence.length
    )
}
