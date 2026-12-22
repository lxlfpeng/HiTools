import { align, summary, type Line, type Row } from './model.ts'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
// Lowercasing a whole word can produce final sigma where a single letter yields sigma.
function fold(s: string) {
  return s.toLowerCase().replaceAll('ς', 'σ')
}

function inline(left: Line, right: Line, key: (s: string) => string, trim: boolean) {
  const a = trim ? left.text.trim() : left.text
  const b = trim ? right.text.trim() : right.text
  let i = 0,
    m = a.length,
    n = b.length
  if (m + n > 2048) {
    const equal = (x: string, y: string) => x === y || key(x) === key(y)
    while (i < m && i < n && equal(a[i], b[i])) i++
    while (m > i && n > i && equal(a[m - 1], b[n - 1])) {
      m--
      n--
    }
    // A shared code-unit prefix/suffix can end inside an emoji or combining sequence.
    // Trim only at a boundary shared by both strings, without materializing the entire line.
    const leftSegments = graphemes.segment(a)
    const rightSegments = graphemes.segment(b)
    while (i > 0) {
      const start = Math.min(leftSegments.containing(i)?.index ?? i, rightSegments.containing(i)?.index ?? i)
      if (start === i) break
      i = start
    }
    function remainder(segments: Intl.Segments, at: number) {
      const part = segments.containing(at)
      return part && part.index < at ? part.index + part.segment.length - at : 0
    }
    while (m < a.length) {
      const step = Math.max(remainder(leftSegments, m), remainder(rightSegments, n))
      if (!step) break
      m += step
      n += step
    }
  }
  let x = left.text.indexOf(a) + i,
    y = right.text.indexOf(b) + i
  left.spans = []
  right.spans = []
  function mark(line: Line, from: number, to: number) {
    line.first ??= from
    if (to === from) return
    const last = line.spans!.at(-1)
    if (last?.[1] === from) last[1] = to
    else line.spans!.push([from, to])
  }
  if (m + n - 2 * i > 2048) {
    mark(left, x, x + m - i)
    mark(right, y, y + n - i)
    return
  }
  const l = Array.from(graphemes.segment(a.slice(i, m)), (s) => s.segment)
  const r = Array.from(graphemes.segment(b.slice(i, n)), (s) => s.segment)
  const u = l.map(key),
    v = r.map(key)
  align(u, v, (p, q) => {
    const endX = x + (l[p]?.length ?? 0),
      endY = y + (r[q]?.length ?? 0)
    if (u[p] !== v[q]) {
      mark(left, x, endX)
      mark(right, y, endY)
    }
    x = endX
    y = endY
  })
}

export function compareText(original: string, revised: string, ignoreCase = false, trim = false) {
  const lines = (s: string) => (s ? s.split(/\r\n?|\n/) : [])
  const a = lines(original),
    b = lines(revised)
  const key = ignoreCase ? fold : (s: string) => s
  const normalize = (s: string) => key(trim ? s.trim() : s)
  const u = a.map(normalize),
    v = b.map(normalize)
  const rows: Row[] = []
  const { counts, changes } = summary()
  align(u, v, (i, j) => {
    const left = i < 0 ? undefined : { number: i + 1, text: a[i] }
    const right = j < 0 ? undefined : { number: j + 1, text: b[j] }
    const kind = !left ? 'added' : !right ? 'removed' : u[i] === v[j] ? 'same' : 'modified'
    if (kind !== 'same') {
      counts[kind]++
      changes.push({ id: rows.length })
      if (left && right) inline(left, right, key, trim)
    }
    rows.push({ id: rows.length, left, right, kind })
  })
  return { rows, counts, changes }
}
