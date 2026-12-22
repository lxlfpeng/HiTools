import { transform, serialize, type JsonNode } from '../formatJson.ts'
import { align, summary, type Row, type Side, type Kind } from './model.ts'

function parse(source: string, side: Side) {
  try {
    return transform(source, 'preview').root!
  } catch (error) {
    throw Object.assign(error as Error, { side })
  }
}

// Compare decimal literals without converting through a floating-point value or expanding exponents.
function decimal(value: string) {
  const [mantissa, exp = '0'] = value.split(/[eE]/)
  const digits = mantissa.replace(/^-/, '').replace('.', '').replace(/^0+/, '')
  if (!digits) return '0'
  let end = digits.length
  while (digits[end - 1] === '0') end--
  const fraction = mantissa.split('.')[1]?.length ?? 0
  return (
    (value.startsWith('-') ? '-' : '') +
    digits.slice(0, end) +
    'e' +
    (BigInt(exp) + BigInt(digits.length - end - fraction))
  )
}

// Intern subtrees by their child IDs, so matching nested arrays neither
// repeatedly serializes the subtree nor loses precision or duplicate elements.
function identities(unordered: boolean) {
  const cache = new WeakMap<JsonNode, number>()
  const ids = new Map<string, number>()
  function identify(node: JsonNode): number {
    const cached = cache.get(node)
    if (cached !== undefined) return cached
    let key: string
    if (node.kind === 'object') {
      key = JSON.stringify(node.children.map((c) => JSON.stringify([c.key, identify(c)])).sort())
    } else if (node.kind === 'array') {
      const items = node.children.map(identify)
      key = JSON.stringify(unordered ? items.sort((a, b) => a - b) : items)
    } else key = node.kind === 'number' ? decimal(node.value) : node.value
    key = node.kind + ':' + key
    const id = ids.get(key) ?? ids.size
    ids.set(key, id)
    cache.set(node, id)
    return id
  }
  return identify
}

type Pair = (a?: JsonNode, b?: JsonNode) => void
function matchUnordered(a: JsonNode[], b: JsonNode[], identify: (n: JsonNode) => number, pair: Pair) {
  const buckets = new Map<number, number[]>()
  for (let j = b.length - 1; j >= 0; j--) {
    const id = identify(b[j])
    const bucket = buckets.get(id) ?? []
    bucket.push(j)
    buckets.set(id, bucket)
  }
  const used = new Set<number>()
  const matches = a.map((node) => {
    const j = buckets.get(identify(node))?.pop()
    if (j !== undefined) used.add(j)
    return j
  })
  const rest = b.filter((_, j) => !used.has(j))
  let next = 0
  a.forEach((node, i) => {
    const j = matches[i]
    pair(node, j === undefined ? rest[next++] : b[j])
  })
  while (next < rest.length) pair(undefined, rest[next++])
}
interface Part {
  label: string
  end: string
}
export interface Branch {
  id: number
  kind: Kind
  changed: boolean
  left?: Part
  right?: Part
  children: Branch[]
}
function part(node?: JsonNode): Part | undefined {
  if (!node) return
  const prefix = node.keyFrom < 0 ? '' : JSON.stringify(node.key) + ': '
  const end = node.children.length ? (node.kind === 'object' ? '}' : ']') : ''
  return { label: prefix + (end ? (end === '}' ? '{' : '[') : serialize(node)), end }
}
function path(parent: string, node?: JsonNode) {
  if (!node) return ''
  if (node.keyFrom < 0) return parent + node.key
  return (
    parent +
    (/^[a-zA-Z_$][\w$]*$/.test(node.key)
      ? (parent ? '.' : '') + node.key
      : '[' + JSON.stringify(node.key) + ']')
  )
}

export function compareJson(original: string, revised: string, unordered = false) {
  const identify = identities(unordered)
  const { counts, changes } = summary()
  const parents: number[] = []
  const branches: number[] = []
  function difference(a?: JsonNode, b?: JsonNode): Kind {
    if (!a) return 'added'
    if (!b) return 'removed'
    if (a.kind !== b.kind) return 'modified'
    if (a.kind === 'object' || a.kind === 'array') return 'same'
    return identify(a) === identify(b) ? 'same' : 'modified'
  }
  function visit(
    a: JsonNode | undefined,
    b: JsonNode | undefined,
    parent: number,
    inherited: Kind,
    leftPath: string,
    rightPath: string
  ): Branch {
    const id = parents.push(parent) - 1
    const kind = inherited === 'same' ? difference(a, b) : inherited
    const row: Branch = { id, kind, changed: kind !== 'same', left: part(a), right: part(b), children: [] }
    if (inherited === 'same' && kind !== 'same') {
      counts[kind]++
      changes.push({ id, left: a ? leftPath || '$' : undefined, right: b ? rightPath || '$' : undefined })
    }
    const pair: Pair = (x, y) => {
      const child = visit(x, y, id, kind, path(leftPath, x), path(rightPath, y))
      row.children.push(child)
      row.changed ||= child.changed
    }
    if (kind !== 'same') {
      for (const child of a?.children ?? []) pair(child, undefined)
      for (const child of b?.children ?? []) pair(undefined, child)
    } else if (a && b && a.kind === 'object') {
      const fields = new Map(b.children.map((c) => [c.key, c]))
      for (const child of a.children) {
        pair(child, fields.get(child.key))
        fields.delete(child.key)
      }
      for (const child of fields.values()) pair(undefined, child)
    } else if (a && b && a.kind === 'array') {
      const l = a.children,
        r = b.children
      if (unordered) matchUnordered(l, r, identify, pair)
      else if (l.length === r.length) l.forEach((node, i) => pair(node, r[i]))
      else align(l.map(identify), r.map(identify), (i, j) => pair(l[i], r[j]))
    }
    if (row.children.length) branches.push(id)
    return row
  }
  const root = visit(parse(original, 'left'), parse(revised, 'right'), -1, 'same', '', '')
  return { root, counts, changes, parents, branches }
}

export function visibleRows(root: Branch, folded: Set<number>, onlyChanges: boolean) {
  const rows: Row[] = []
  const numbers = { left: 0, right: 0 }
  function visit(node: Branch, pad: string, commaLeft: boolean, commaRight: boolean) {
    const { id } = node
    const collapsed = folded.has(id)
    const kind = collapsed && node.changed && node.kind === 'same' ? 'modified' : node.kind
    function line(side: Side, comma: boolean, close = false) {
      const part = node[side]
      if (!part || (close && !part.end)) return
      const suffix = collapsed && part.end ? ' … ' + part.end : ''
      const value = close ? part.end : part.label + suffix
      return {
        text: pad + value + (comma && (close || collapsed || !part.end) ? ',' : ''),
        number: ++numbers[side]
      }
    }
    rows.push({
      id,
      kind,
      foldable: !!node.children.length,
      left: line('left', commaLeft),
      right: line('right', commaRight)
    })
    if (collapsed || !node.children.length) return
    const children = onlyChanges ? node.children.filter((c) => c.changed) : node.children
    const lastLeft = children.findLast((c) => c.left),
      lastRight = children.findLast((c) => c.right)
    for (const child of children) visit(child, pad + '  ', child !== lastLeft, child !== lastRight)
    rows.push({ id, kind, left: line('left', commaLeft, true), right: line('right', commaRight, true) })
  }
  visit(root, '', false, false)
  return rows
}
