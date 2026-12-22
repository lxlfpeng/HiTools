import { parser } from '@lezer/json'
import { jsonTokens, searchOffsets, type Scope } from './jsonScan.ts'

export { pageSize, searchOffsets, type Scope } from './jsonScan.ts'

export type Operation = 'format' | 'compact' | 'escape' | 'unescape' | 'preview'
export interface JsonNode {
  key: string
  kind: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null'
  value: string
  children: JsonNode[]
  from: number
  to: number
  keyFrom: number
  keyTo: number
}

function invalid(text: string, position: number, message: string): never {
  const lines = text.slice(0, position).split(/\r\n?|\n/)
  throw Object.assign(
    new SyntaxError(message + '\n第 ' + lines.length + ' 行，第 ' + (lines.at(-1)!.length + 1) + ' 列'),
    { offset: position }
  )
}

// Jackson's numeric parser sometimes reports the beginning of the
// fractional/exponent part even though it describes a later character.
function invalidToken(text: string, pos: number, message: string): never {
  function describe(char: string) {
    const code = char.charCodeAt(0)
    const hex = code > 255 ? ' / 0x' + code.toString(16) : ''
    return /[\x00-\x1f\x7f-\x9f]/.test(char)
      ? '(CTRL-CHAR, code ' + code + ')'
      : "'" + char + "' (code " + code + hex + ')'
  }
  function unrecognized(start: number): never {
    const token = /^[+-]?[\p{ID_Continue}$]+/u.exec(text.slice(start, start + 256))![0]
    invalid(
      text,
      start,
      "Unrecognized token '" +
        token +
        "': was expecting (JSON String, Number, Array, Object or token 'null', 'true' or 'false')"
    )
  }
  if (message.startsWith('Bad escaped character') && pos < text.length)
    invalid(text, pos, 'Unrecognized character escape ' + describe(text[pos]))
  function numberError(offset: number, char: string, reason: string): never {
    const part = describe(char)
    invalid(text, offset, 'Unexpected character (' + part + ') in numeric value: ' + reason)
  }
  // Jackson uses a separate number path when the integer part is zero.
  const afterZero = (i: number) => text[i - 1] === '0' && !/[0-9]/.test(text[i - 2])
  if (message.startsWith('Unterminated fractional number')) {
    const offset = pos < text.length && afterZero(pos - 1) ? pos : pos - 1
    return numberError(offset, text[pos] ?? '.', 'Decimal point not followed by a digit')
  }
  if (message.startsWith('Exponent part is missing')) {
    if (pos === text.length) invalid(text, pos, 'Unexpected end-of-inputexpected a digit for number exponent')
    const exponent = pos - (/[+-]/.test(text[pos - 1]) ? 2 : 1)
    let start = exponent
    while (start && /[0-9]/.test(text[start - 1])) start--
    const fraction = text[start - 1] === '.' ? start - 1 : exponent
    return numberError(
      afterZero(fraction) ? pos : fraction,
      text[pos],
      'Exponent indicator not followed by a digit'
    )
  }
  // V8 points inside a literal when the next token can start a number
  // or string. Jackson reports the beginning of the malformed keyword.
  const words = ['true', 'false', 'null']
  if (/^Unexpected (number|string) in JSON/.test(message)) {
    let start = pos
    while (start > 0 && /[a-z]/.test(text[start - 1])) start--
    const prefix = text.slice(start, pos)
    if (prefix && words.some((word) => word.startsWith(prefix) && word !== prefix)) unrecognized(start)
  }
  if (/[\p{L}\p{N}_]/u.test(text.charAt(pos))) {
    for (const word of words) if (text.endsWith(word, pos)) unrecognized(pos - word.length)
  }
  // Jackson checks the separator while consuming a root number. For
  // other roots it reads one more token before reporting a second value.
  if (message === '只能输入一个 JSON 值') {
    function missingSpace(at: number): never {
      invalid(
        text,
        at,
        'Unexpected character (' + describe(text[at]) + '): Expected space separating root-level values'
      )
    }
    if (/[0-9]/.test(text[pos - 1])) missingSpace(pos)
    if (text[pos] === '-' && pos + 1 === text.length)
      invalid(text, pos + 1, 'Unexpected end-of-inputNo digit following sign')

    // Only inspect the second numeric token, never the rest of the document.
    const number = /-?(0|[1-9]\d*)(\.\d*)?([eE][+-]?\d*)?/y
    number.lastIndex = pos
    const parts = number.exec(text)
    if (parts) {
      const end = number.lastIndex
      if (parts[1] === '0' && /[0-9]/.test(text[end]) && !parts[2] && !parts[3])
        invalid(text, end, 'Invalid numeric value: Leading zeroes not allowed')
      if (parts[2] === '.')
        invalidToken(text, end - (parts[3]?.length ?? 0), 'Unterminated fractional number')
      if (parts[3] && !/\d$/.test(parts[3])) invalidToken(text, end, 'Exponent part is missing')
      if (end < text.length && !/[ \t\r\n]/.test(text[end])) missingSpace(end)
    }
  }
  // Only adjust a rejected value, not a missing colon or comma.
  if (message.startsWith('Expected ')) invalid(text, pos, message)
  // V8 reports a minus at the following character, but a plus at the sign.
  const sign = message.startsWith('No number after minus sign') ? pos - 1 : pos
  const literal = /^(?:[+-](?:INF|Infinity)|Infinity|NaN)(?![\p{ID_Continue}$])/u.exec(
    text.slice(sign, sign + 11)
  )
  if (literal)
    invalid(
      text,
      sign + literal[0].length,
      "Non-standard token '" + literal[0] + "': enable `JsonReadFeature.ALLOW_NON_NUMERIC_NUMBERS` to allow"
    )
  if ((text[sign] === '+' || text[sign] === '-') && text[sign + 1] === 'I') {
    if (sign + 2 === text.length) invalid(text, sign + 2, 'Unexpected end-of-input in a Number value')
    if (!/[nN]/.test(text[sign + 2])) return invalid(text, sign + 2, message)
    unrecognized(sign)
  }
  invalid(text, text[pos] === '+' ? pos + 1 : pos, message)
}

function checkKey(text: string, seen: Set<string>, key: RegExpExecArray) {
  const name = JSON.parse(key[0]) as string
  if (seen.has(name))
    invalid(text, key.index + key[0].length, "同一对象中有重复的键 '" + name + "'，已保留原文。")
  seen.add(name)
  return name
}

// JSON.parse ignores duplicate keys. On failure only, check complete keys
// in the valid prefix, so a later syntax error cannot mask an earlier duplicate.
function rejectSyntax(text: string, position: number, message: string): never {
  const stack: (Set<string> | null)[] = []
  let previous = ''
  for (const token of text.matchAll(jsonTokens())) {
    const raw = token[0]
    if (token.index + raw.length > position) break
    if (raw === '{' || raw === '[') {
      if (stack.length >= 255) invalid(text, token.index, 'JSON 嵌套层数过多')
      stack.push(raw === '{' ? new Set() : null)
    } else if (raw === '}' || raw === ']') stack.pop()
    else if (raw.startsWith('"') && (previous === '{' || previous === ',')) {
      const fields = stack.at(-1)
      if (fields) checkKey(text, fields, token)
    }
    previous = raw
  }
  invalidToken(text, position, message)
}

// V8 omits the offset for some errors, including invalid literals and
// trailing commas in arrays. Use the editor grammar only on that error path.
function syntaxError(text: string, message: string): never {
  const position = / at position (\d+)(?: \(line \d+ column \d+\))?$/.exec(message)
  if (position) {
    const reason = message.startsWith('Unexpected non-whitespace character after JSON')
      ? '只能输入一个 JSON 值'
      : message.slice(0, position.index)
    rejectSyntax(text, Number(position[1]), reason)
  }
  // With an incomplete escape V8 gives no offset and Lezer marks
  // the opening quote. Jackson reports the missing escaped character.
  if (message === 'Unexpected end of JSON input' && text.endsWith('\\'))
    rejectSyntax(text, text.length, 'Unexpected end-of-input in character escape sequence')
  const cursor = parser.parse(text).cursor()
  do {
    if (!cursor.type.isError) continue
    let offset = cursor.from
    // For a non-ASCII invalid escape V8 omits the position and Lezer
    // rejects the whole string. Skip valid escaped pairs (including \\).
    if (text[offset] === '"' && message.startsWith('Unexpected token')) {
      for (let i = offset + 1; i < text.length && text[i] !== '"'; i++) {
        if (text[i] !== '\\') continue
        const escaped = text[++i]
        if (escaped && !'"\\/bfnrtu'.includes(escaped)) {
          offset = i
          message = 'Bad escaped character in JSON'
          break
        }
      }
    }
    rejectSyntax(text, offset, message)
  } while (cursor.next())
  throw new SyntaxError(message)
}

// Consume the original tokens to preserve numeric literals, key order, and duplicate-key diagnostics.
function parse(text: string): JsonNode {
  if (/^[ \r\n\t]*$/.test(text)) invalid(text, text.length, '请输入 JSON 内容')
  try {
    JSON.parse(text)
  } catch (error) {
    syntaxError(text, (error as Error).message)
  }
  const token = jsonTokens()
  function next() {
    return token.exec(text)!
  }
  function read(key: string, first: RegExpExecArray, depth: number): JsonNode {
    const raw = first[0]
    const kind =
      raw === '{'
        ? 'object'
        : raw === '['
          ? 'array'
          : raw[0] === '"'
            ? 'string'
            : raw === 'null'
              ? 'null'
              : raw === 'true' || raw === 'false'
                ? 'boolean'
                : 'number'
    const node: JsonNode = {
      key,
      kind,
      value: kind === 'string' ? JSON.parse(raw) : raw,
      children: [],
      from: first.index,
      to: token.lastIndex,
      keyFrom: -1,
      keyTo: -1
    }
    if (kind !== 'array' && kind !== 'object') return node
    if (depth >= 255) invalid(text, first.index, 'JSON 嵌套层数过多')
    const seen = new Set<string>()
    let current = next()
    while (current[0] !== '}' && current[0] !== ']') {
      if (kind === 'object') {
        const name = checkKey(text, seen, current)
        next() // colon
        const child = read(name, next(), depth + 1)
        child.keyFrom = current.index
        child.keyTo = current.index + current[0].length
        node.children.push(child)
      } else node.children.push(read('[' + node.children.length + ']', current, depth + 1))
      current = next()
      if (current[0] === ',') current = next()
    }
    node.to = token.lastIndex
    return node
  }
  return read('JSON', next(), 0)
}

function quote(text: string) {
  return JSON.stringify(text)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}
// Emit each token once. Joining a complete subtree at every level repeatedly
// copies its contents and prevents callers from bounding the output as it grows.
export function writeJson(node: JsonNode, indent: number, write: (part: string) => void, level = 0) {
  const object = node.kind === 'object'
  if (!object && node.kind !== 'array') {
    write(node.kind === 'string' ? quote(node.value) : node.value)
    return
  }
  write(object ? '{' : '[')
  if (node.children.length) {
    const pad = indent ? '\n' + ' '.repeat((level + 1) * indent) : ''
    for (const [index, child] of node.children.entries()) {
      if (index) write(',')
      if (pad) write(pad)
      if (object) write(quote(child.key) + (indent ? ': ' : ':'))
      writeJson(child, indent, write, level + 1)
    }
    if (indent) write('\n' + ' '.repeat(level * indent))
  }
  write(object ? '}' : ']')
}
export function serialize(node: JsonNode, indent = 0, level = 0): string {
  const parts: string[] = []
  writeJson(node, indent, (part) => parts.push(part), level)
  return parts.join('')
}
export function formatJson(text: string, indent = 4) {
  return serialize(parse(text), indent)
}
export function transform(text: string, operation: Operation, editorOffsets = false) {
  if (operation === 'unescape') {
    const literal = text.trimStart().startsWith('"')
      ? text
      : '"' + text.replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"'
    text = parse(literal).value.replace(/[\ud800-\udfff]/gu, (c) => '\\u' + c.charCodeAt(0).toString(16))
  }
  // The editor counts each line break as one character. Keep the original
  // source for saving and escaping, but index preview nodes in editor space.
  const preview = operation === 'preview' || operation === 'unescape'
  let root = parse(editorOffsets && preview ? text.replace(/\r\n?/g, '\n') : text)
  if (operation === 'escape') return { text: JSON.stringify(text).slice(1, -1), root: null }
  if (operation === 'format' || operation === 'compact') {
    const output = serialize(root, operation === 'format' ? 4 : 0)
    if (output !== text) root = parse(output)
    text = output
  }
  return { text, root }
}
export function displayValue(node: JsonNode) {
  return node.kind === 'object'
    ? 'Object'
    : node.kind === 'array'
      ? 'Array'
      : node.kind === 'null'
        ? '<null>'
        : node.value
}
// Siblings never overlap and are sorted by their original source offsets.
function childAt(node: JsonNode, offset: number): JsonNode | undefined {
  let low = 0,
    high = node.children.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (node.children[mid].to <= offset) low = mid + 1
    else high = mid
  }
  const child = node.children[low]
  return child && child.from <= offset ? child : undefined
}
export function branch(root: JsonNode, node: JsonNode) {
  const path = [root]
  while (root !== node) {
    const child = childAt(root, node.from)
    if (!child) break
    path.push(child)
    root = child
  }
  return path
}
export function copyNode(root: JsonNode, node: JsonNode, action: string) {
  const value = (n: JsonNode) => (n.kind === 'string' ? n.value : serialize(n))
  switch (action) {
    case '复制Key':
      return node.key
    case '复制Value':
      return value(node)
    case '复制Key+Value':
      return quote(node.key) + ': ' + serialize(node)
    case '复制 节点内容':
      return serialize(node)
    case '复制 节点内容带格式':
      return serialize(node, 4)
    case '复制 MAP式内容':
      return quote(node.key) + ',' + quote(value(node))
  }
  const path = branch(root, node)
  if (action === '复制 路径') {
    return (
      path
        .slice(1)
        .reduce(
          (s, c, i) =>
            s +
            (path[i].kind === 'array'
              ? c.key
              : /^[a-zA-Z_$][\w$]*$/.test(c.key)
                ? (s ? '.' : '') + c.key
                : '[' + quote(c.key) + ']'),
          ''
        ) || '$'
    )
  }
  let level = path.length - 3
  if (level < 0) return ''
  for (let i = level; i >= 0; i--)
    if (path[i].kind === 'array') {
      level = i
      break
    }
  let result = ''
  for (const child of path[level].children) {
    let match: JsonNode | undefined = child
    for (let i = level + 2; match && i < path.length; i++) {
      match = match.kind === path[i - 1].kind ? match.children.find((c) => c.key === path[i].key) : undefined
    }
    if (match) result += value(match) + '\n'
  }
  return result
}

export interface Hit {
  from: number
  to: number
  node: JsonNode | null
}
export function searchPage(
  text: string,
  root: JsonNode | null,
  query: string,
  sensitive: boolean,
  scope: Scope,
  index: number
) {
  const results = searchOffsets(text, !!root, query, sensitive, scope, index)
  return {
    ...results,
    page: results.page.map(({ from, to, offset }) => ({ from, to, node: nodeAt(root, offset) }))
  }
}
export function searchJson(
  text: string,
  root: JsonNode | null,
  query: string,
  sensitive: boolean,
  scope: Scope
) {
  return searchPage(text, root, query, sensitive, scope, 0).page
}
export function nodeAt(root: JsonNode | null, offset: number | undefined): JsonNode | null {
  if (offset === undefined) return null
  let node = root
  while (node && node.from !== offset) {
    node = childAt(node, offset) ?? null
  }
  return node
}
