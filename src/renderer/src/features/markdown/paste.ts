import DOMPurify from 'dompurify'
import TurndownService from 'turndown'
import type { MarkdownImage } from '../../../../shared/markdown'

const convert = new TurndownService({
  headingStyle: 'atx',
  bulletListMarker: '-',
  codeBlockStyle: 'fenced',
  emDelimiter: '*',
  hr: '---'
})
convert.addRule('tex', {
  filter: (node) => node.matches('span.md-tex'),
  replacement: (_, node) =>
    node.textContent.startsWith('$$') ? '\n\n' + node.textContent + '\n\n' : node.textContent
})
convert.addRule('strike', {
  filter: (node) => node.matches('s,strike,del'),
  replacement: (content) => '~~' + content + '~~'
})
convert.addRule('task', {
  filter: (node) => node.matches('input[type=checkbox]'),
  replacement: (_, node) => (node.hasAttribute('checked') ? '[x] ' : '[ ] ')
})
convert.addRule('item', {
  filter: 'li',
  replacement: (content, node) => {
    const list = node.parentElement
    const prefix =
      list?.tagName === 'OL'
        ? Number(list.getAttribute('start') ?? 1) + Array.from(list.children).indexOf(node) + '. '
        : '- '
    return (
      prefix +
      content.trim().replace(/\n/g, '\n' + ' '.repeat(prefix.length)) +
      (node.nextElementSibling ? '\n' : '')
    )
  }
})
convert.addRule('code', {
  filter: 'pre',
  replacement: (_, pre) => {
    const code = pre.querySelector('code') ?? pre
    const source = code.textContent.replace(/\r\n?/g, '\n').replace(/\n$/, '')
    const lang =
      [code.className, pre.className].join(' ').match(/(?:^|\s)(?:language|lang)-([\w+#.-]+)/i)?.[1] ??
      code.dataset.language ??
      pre.dataset.language ??
      ''
    // A fence must be longer than any literal fence in the snippet.
    let length = 3
    for (const run of source.matchAll(/`+/g)) length = Math.max(length, run[0].length + 1)
    const fence = '`'.repeat(length)
    return '\n\n' + fence + (/^[\w+#.-]+$/.test(lang) ? lang : '') + '\n' + source + '\n' + fence + '\n\n'
  }
})
convert.addRule('table', {
  filter: 'table',
  replacement: (_, node) => {
    const table = node as HTMLTableElement
    const rows = Array.from(table.rows, (row) =>
      Array.from(row.cells, (cell) =>
        convert
          .turndown(cell)
          .trim()
          .replace(/\s*\n+\s*/g, '<br>')
          .replace(/(?<!\\)\|/g, '\\|')
      )
    )
    const width = Math.max(...rows.map((row) => row.length))
    if (!rows.length || !width) return ''
    const line = (cells: string[]) =>
      '| ' + Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ') + ' |'
    const separator = Array.from(table.rows[0].cells, (cell) => {
      const align = cell.align || cell.style.textAlign
      return align === 'right' ? '---:' : align === 'center' ? ':---:' : align === 'left' ? ':---' : '---'
    })
    const title = table.caption ? convert.turndown(table.caption) + '\n\n' : ''
    return (
      '\n\n' +
      title +
      [
        line(rows[0]),
        line(Array.from({ length: width }, (_, i) => separator[i] ?? '---')),
        ...rows.slice(1).map(line)
      ].join('\n') +
      '\n\n'
    )
  }
})

function fragment(html: string, images: MarkdownImage[]) {
  // Extract KaTeX source in an inert template before stripping MathML and presentation copies.
  const template = document.createElement('template')
  template.innerHTML = html
  const placeholders = template.content.querySelectorAll('img')
  placeholders.forEach((node, index) => {
    if (images[index]) node.setAttribute('src', images[index].path)
  })
  template.content.querySelectorAll('.katex-display,.katex').forEach((el) => {
    const formula = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent
    if (formula) {
      const tex = document.createElement('span')
      tex.className = 'md-tex'
      tex.textContent = el.matches('.katex-display') ? '$$\n' + formula + '\n$$' : '$' + formula + '$'
      el.replaceWith(tex)
    }
  })
  const dom =
    DOMPurify.sanitize(template.innerHTML, {
      RETURN_DOM_FRAGMENT: true,
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'iframe', 'form', 'template', 'video', 'audio', 'source', 'object', 'embed'],
      FORBID_ATTR: ['srcset', 'id', 'name']
    }) ?? document.createDocumentFragment()
  dom
    .querySelectorAll('button,[role="button"],[aria-hidden=true],.line-numbers-rows,.copy-code')
    .forEach((el) => el.remove())
  dom.querySelectorAll('pre br').forEach((br) => br.replaceWith('\n'))
  dom.querySelectorAll('span[style],b[style]').forEach((el) => {
    const style = (el as HTMLElement).style
    if (el.tagName === 'B' && style.fontWeight === 'normal') {
      el.replaceWith(...el.childNodes)
      return
    }
    if (el.closest('pre,code')) return
    for (const tag of [
      style.fontStyle === 'italic' && 'em',
      (style.fontWeight === 'bold' || Number(style.fontWeight) >= 600) && 'strong',
      style.textDecoration.includes('line-through') && 'del'
    ]) {
      if (!tag || el.closest(tag) || el.querySelector(tag)) continue
      const wrapper = document.createElement(tag)
      wrapper.append(...el.childNodes)
      el.append(wrapper)
    }
  })
  return dom
}

const markdownSigns =
  /^ {0,3}(?:#{1,6}\s|`{3,}|~{3,}|>\s|(?:[-+*]|\d+[.)])\s+|(?:\|?\s*:?-{3,}:?\s*\|))|\*\*[^*\n]+\*\*|!?\[[^\]\n]*\]\([^)]+\)/m
export function smartPaste(plain: string, html: string, markdown: string, images: MarkdownImage[] = []) {
  if (markdown) return markdown
  if (!html) return plain
  const dom = fragment(html, images)
  const rich = dom.querySelector(
    'h1,h2,h3,h4,h5,h6,strong,b,i,em,del,s,blockquote,table,ol,ul,li,a[href],img,hr,.md-tex'
  )
  // Editors often supply a syntax-highlighted HTML wrapper around literal Markdown.
  const code = dom.querySelector('pre code[class*="language-"],pre[class*="language-"]')
  const language = code?.className.match(/language-([\w+#.-]+)/)?.[1]
  if (
    plain &&
    (!language || /^(?:md|markdown|text|plaintext)$/i.test(language)) &&
    ((!rich && !dom.querySelector('code,pre,br,p')) ||
      (markdownSigns.test(plain) &&
        (!rich || (/^(?:#{1,6} |`{3,}|~{3,})/m.test(plain) && dom.querySelector('pre:only-child')))))
  )
    return plain
  const result = convert.turndown(dom)
  return result.trim() ? result : plain
}

export async function attachments(files: File[]): Promise<MarkdownImage[]> {
  return Promise.all(
    files.map(async (file) => {
      if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type) || file.size > 16 * 1024 * 1024)
        throw Error('支持 16 MiB 以内的 PNG、JPEG、WebP、GIF 或 AVIF 图片')
      const ext = file.type.slice(6).replace('jpeg', 'jpg')
      return {
        path: 'assets/' + crypto.randomUUID() + '.' + ext,
        data: new Uint8Array(await file.arrayBuffer())
      }
    })
  )
}

// Pasting a heading or a table immediately after a sentence would turn the
// first line into plain text. Only separate whole blocks, never inline snippets.
export function separateBlocks(text: string, left: string, right: string) {
  if (!/^(?:#{1,6} |\x60{3,}|~{3,}|> |[-+*] |\d+[.)] |\|.*\|[ \t]*\n|\$\$\n)|\n\n/.test(text)) return text
  if (left && !left.endsWith('\n') && !text.startsWith('\n')) text = '\n\n' + text
  if (right && !right.startsWith('\n') && !text.endsWith('\n')) text += '\n\n'
  return text
}
