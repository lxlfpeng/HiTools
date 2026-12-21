import { parser } from '@lezer/xml'
import { SaxesParser } from 'saxes'
import { transform, writeJson } from '../formatJson.ts'
import type { PreviewFormat } from './previewKind'

const textContainers = new Set(['string', 'p', 'pre', 'textarea', 'text', 'tspan'])
const inline = /^(?:b|i|u|s|em|strong|span|br|font|small|big|tt|sub|sup|strike|annotation|xliff:g)$/

// The strict parser decodes xml:space and identifies real DTD declarations.
// Keep offsets so the formatter can copy original spelling, quotes and entities.
function validateXml(text: string) {
  const xml = new SaxesParser({ xmlns: true })
  const stack: string[] = []
  const inlineTags = new Set<number>()
  const preserve = new Set<number>()
  xml.on('error', () => {
    throw Error('XML 格式有误（第 ' + xml.line + ' 行，第 ' + xml.column + ' 列），已保留原文')
  })
  xml.on('doctype', () => {
    throw Error('含有 DOCTYPE 的 XML 仅支持查看原文')
  })
  xml.on('opentag', (tag) => {
    if (stack.length >= 128) throw Error('XML 嵌套过深（最多 128 层），已保留原文')
    const parent = stack.at(-1)
    if (
      tag.attributes['xml:space']?.value === 'preserve' ||
      textContainers.has(tag.local) ||
      (tag.local === 'item' && (parent === 'plurals' || parent === 'string-array'))
    )
      preserve.add(xml.position)
    if (
      tag.name === 'br' ||
      (!tag.isSelfClosing && (inline.test(tag.name) || (tag.name === 'a' && tag.attributes.href)))
    )
      inlineTags.add(xml.position)
    stack.push(tag.local)
  })
  xml.on('closetag', () => {
    stack.pop()
  })
  xml.write(text).close()
  return { preserve, inlineTags }
}

function formatXml(text: string, write: (part: string) => void) {
  const { preserve, inlineTags } = validateXml(text)
  const tree = parser.parse(text)
  tree.iterate({
    enter(node) {
      if (node.type.isError) throw Error('无法解析 XML，已保留原文')
    }
  })
  type Node = typeof tree.topNode
  const raw = (node: Node) => text.slice(node.from, node.to)
  let first = true
  function line(value: string) {
    if (!first) write('\n')
    first = false
    write(value)
  }
  function visit(node: Node, depth: number) {
    const pad = '  '.repeat(depth)
    if (node.name !== 'Element') {
      if (raw(node).trim()) line(pad + raw(node))
      return
    }
    const tag = node.firstChild!
    if (preserve.has(tag.to)) {
      line(pad + raw(node))
      return
    }
    const attributes = tag.getChildren('Attribute')
    if (attributes.length > 1 && tag.to - tag.from + pad.length > 48) {
      line(pad + text.slice(tag.from, attributes[0].from).trimEnd())
      for (const attribute of attributes) line(pad + '  ' + raw(attribute))
      write(raw(tag.lastChild!))
    } else line(pad + raw(tag))

    // XML whitespace excludes non-breaking and ideographic spaces. Never
    // reindent mixed text, references, or CDATA between children.
    const children: Node[] = []
    for (let child = tag.nextSibling; child && child.name !== 'CloseTag'; child = child.nextSibling) {
      if (child.name === 'Text' && /^[ \t\r\n]*$/.test(raw(child))) continue
      if (!['Element', 'Comment', 'ProcessingInst'].includes(child.name)) {
        write(text.slice(tag.to, node.to))
        return
      }
      children.push(child)
    }
    if (children.every((c) => c.name === 'Element' && inlineTags.has(c.firstChild!.to))) {
      write(text.slice(tag.to, node.to))
      return
    }
    for (const child of children) visit(child, depth + 1)
    line(pad + raw(node.lastChild!))
  }
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) visit(node, 0)
}

export function formatPreview(text: string, format: PreviewFormat) {
  const source = text.replace(/^\uFEFF/, '')
  const parts: string[] = []
  let remaining = 2_000_000
  function write(part: string) {
    if (part.length > remaining) throw Error('美化后的内容过大，已保留原文')
    remaining -= part.length
    parts.push(part)
  }
  if (format === 'XML') formatXml(source, write)
  else {
    try {
      const { root } = transform(source, 'preview')
      writeJson(root!, 2, write)
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e
      const location = e.message.match(/第 \d+ 行，第 \d+ 列$/)?.[0]
      const message = e.message.startsWith('JSON 嵌套层数过多')
        ? 'JSON 嵌套过深（最多 255 层）'
        : e.message.startsWith('同一对象中有重复的键')
          ? 'JSON 中存在重复的键'
          : 'JSON 格式有误'
      throw Error(message + (location ? '（' + location + '）' : '') + '，已保留原文')
    }
  }
  return parts.join('')
}
