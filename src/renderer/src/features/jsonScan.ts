// Shared by the parser and the search worker. Keep parsing dependencies out of the search worker.
export type Scope = '全部' | '文本' | '节点'

export function jsonTokens() {
  return /"(?:\\.|[^"\\])*"|[^\s"{}[\],:]+|[{}[\],:]/g
}

export const pageSize = 4096
export function searchOffsets(
  text: string,
  hasTree: boolean,
  query: string,
  sensitive: boolean,
  scope: Scope,
  index: number
) {
  const first = Math.floor(index / pageSize) * pageSize
  const page: { from: number; to: number; offset?: number }[] = []
  let total = 0
  if (!query) return { first, page, total }
  // Java UNICODE_CASE groups all four forms of I. ECMAScript /iu
  // leaves the dotted capital and dotless small forms out of that group.
  const literal = query.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')
  const pattern = sensitive
    ? new RegExp(literal, 'gu')
    : new RegExp(literal.replace(/[iIİı]/g, '[iİı]'), 'giu')
  const raw = new RegExp(pattern)
  let pending = scope === '节点' ? null : raw.exec(text)
  function add(from: number, to: number, offset?: number) {
    if (total >= first && page.length < pageSize) page.push({ from, to, offset })
    total++
  }
  function consume(end: number, offset?: number) {
    while (pending && pending.index < end) {
      add(pending.index, pending.index + pending[0].length, offset)
      pending = raw.exec(text)
    }
  }
  // A JSON escape occupies one UTF-16 unit in the decoded value.
  function advance(pos: number, units: number) {
    while (units-- > 0) if (text[pos++] === '\\') pos += text[pos] === 'u' ? 5 : 1
    return pos
  }
  function token(offset: number, value: string, start: number, end: number) {
    consume(start)
    const quoted = text[start] === '"'
    const escaped = quoted && end - start > value.length + 2
    const before = total
    if (scope === '节点' || escaped) {
      let pos = start + Number(quoted),
        last = 0
      for (const m of value.matchAll(pattern)) {
        const gap = m.index - last
        const a = escaped ? advance(pos, gap) : pos + gap
        pos = escaped ? advance(a, m[0].length) : a + m[0].length
        last = m.index + m[0].length
        consume(a, offset)
        if (!pending || pending.index >= pos) add(a, pos, offset)
        if (scope === '节点') break
      }
    }
    consume(end, offset)
    return total > before
  }
  // Only documents with a validated preview enter this walk. Keep source
  // offsets rather than a second tree or a set of every matching character.
  if (hasTree && scope !== '文本') {
    const tokens = jsonTokens()
    const next = () => tokens.exec(text)!
    function scan(item: RegExpExecArray, key?: RegExpExecArray) {
      const offset = item.index
      const keyHit = key && token(offset, JSON.parse(key[0]), key.index, key.index + key[0].length)
      if (key) consume(offset, offset)
      const raw = item[0]
      if (raw === '{' || raw === '[') {
        consume(offset + 1, offset)
        let part = next()
        while (part[0] !== '}' && part[0] !== ']') {
          if (raw === '{') {
            next() // colon
            scan(next(), part)
          } else scan(part)
          part = next()
          if (part[0] === ',') part = next()
        }
        consume(tokens.lastIndex, offset)
      } else if (scope !== '节点' || !keyHit) {
        token(offset, raw[0] === '"' ? JSON.parse(raw) : raw, offset, tokens.lastIndex)
      }
    }
    scan(next())
  }
  consume(text.length)
  return { first, page, total }
}
