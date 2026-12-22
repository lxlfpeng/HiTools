export const modes = ['编解码', '内容处理', '大小写转换', '命名转换', '标点转换']
export const options = [
  ['Base64', 'URL', 'Unicode', '转义'],
  ['去重', '升序', '降序', '去空行', '去首尾空格', '去空格', '去换行', '加行号'],
  ['全部大写', '全部小写', '首字母大写', '大小写反转'],
  ['小驼峰', '大驼峰', '下划线', '中划线', '常量'],
  ['中文转英文', '英文转中文', '全角转半角', '半角转全角']
]
function codec(text: string, i: number, reverse: boolean) {
  if (i === 0) {
    if (reverse)
      return new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(atob(text.replace(/\s/g, '')), (c) => c.charCodeAt(0))
      )
    const bytes = new TextEncoder().encode(text)
    let binary = ''
    for (let j = 0; j < bytes.length; j += 16384)
      binary += String.fromCharCode(...bytes.subarray(j, j + 16384))
    return btoa(binary)
  }
  if (i === 1)
    return reverse
      ? decodeURIComponent(text)
      : encodeURIComponent(text).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  if (reverse) {
    const decoded = text.replace(/\\(?:u[\da-fA-F]{4}|[\s\S]|$)/g, (code) => {
      if (i === 2 && code === "\\'") return "'"
      if (i === 2 && !/^\\[unrtbf\\"/]/.test(code)) return code
      return JSON.parse('"' + code + '"')
    })
    encodeURIComponent(decoded)
    return decoded
  }
  const raw = JSON.stringify(text).slice(1, -1)
  return i === 3
    ? raw
    : raw.replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'))
}
// Match the host separately so punctuation after a bare address belongs to the sentence.
// Path/query commas can be data (e.g. ?ids=1,2) or introduce Chinese prose.
const address =
  /((?:https?:\/\/|ftp:\/\/|www\.)(?:[\p{L}\p{N}._~:%+$&*-]+@)?(?:[\p{L}\p{N}._-]+|\[[a-f\d:.]+\])(?::\d+)?)|(?<![\w.%+-])[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/giu

// Stop at the first unmatched closing bracket. Keep paired brackets in paths and queries.
function urlEnd(text: string, start: number, end: number) {
  if ('/?#'.includes(text[end])) {
    const part =
      /[\p{L}\p{N}\p{M}\p{Extended_Pictographic}\p{Emoji_Component}._~/?#@$&*+=%|-]+|'|[,:;!](?!\p{Script=Han})|[()[\]]/uy
    part.lastIndex = end
    const closing: string[] = []
    const quoted = text[start - 1] === "'"
    let valueQuote = false
    let token
    while ((token = part.exec(text))) {
      const c = token[0]
      if (c === "'") {
        // An apostrophe can close a quoted query value or the surrounding prose.
        if (valueQuote) valueQuote = false
        else if (text[end - 1] === '=') valueQuote = true
        else if (
          quoted &&
          /^(?:[.,:;!?]*(?:$|[\s，。！？；）)\]]|\p{Script=Han}))/u.test(text.slice(part.lastIndex))
        )
          break
      }
      if (c === '(' || c === '[') closing.push(c === '(' ? ')' : ']')
      else if ((c === ')' || c === ']') && closing.pop() !== c) break
      end = part.lastIndex
    }
  }
  while (end > start && ',.:;!?'.includes(text[end - 1])) end--
  return end
}

function punctuation(text: string, i: number, links: boolean, numbers: boolean) {
  const en = ',.:;()[]{}!?',
    cn = '，。：；（）【】｛｝！？'
  let single = false,
    double = false
  function singleChar(c: string, pos: number) {
    if (i === 0) {
      if (/[“”＂「」]/.test(c)) return '"'
      if (/[‘’＇『』]/.test(c)) return "'"
      return (en + ',.[]')[(cn + '、．［］').indexOf(c)] ?? c
    }
    if (i === 1) {
      if (c === '"') return (double = !double) ? '“' : '”'
      const pair = (text[pos - 1] ?? '') + (text[pos + 1] ?? '')
      if (c === "'" && !/^[a-z]{2}$/i.test(pair)) return (single = !single) ? '‘' : '’'
      if (numbers && /[.,:]/.test(c) && /^\d\d$/.test(pair)) return c
      return cn[en.indexOf(c)] ?? c
    }
    if (i === 2)
      return c === '　' ? ' ' : /[！-～]/.test(c) ? String.fromCharCode(c.charCodeAt(0) - 65248) : c
    return c === ' ' ? '　' : /[!-~]/.test(c) ? String.fromCharCode(c.charCodeAt(0) + 65248) : c
  }
  let out = '',
    pos = 0
  if (links) {
    const pattern = new RegExp(address)
    let match
    while ((match = pattern.exec(text))) {
      const start = match.index
      const end = match[1] ? urlEnd(text, start, pattern.lastIndex) : pattern.lastIndex
      pattern.lastIndex = end
      while (pos < start) {
        out += singleChar(text[pos], pos)
        pos++
      }
      out += text.slice(start, end)
      pos = end
    }
  }
  while (pos < text.length) {
    out += singleChar(text[pos], pos)
    pos++
  }
  return out
}
const capital = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1).toLowerCase()
export function processText(
  text: string,
  mode: number,
  i: number,
  reverse = false,
  links = true,
  numbers = true
) {
  if (mode === 0) return codec(text, i, reverse)
  if (mode === 2)
    return [
      () => text.toUpperCase(),
      () => text.toLowerCase(),
      () => text.replace(/\p{L}+/gu, capital),
      () => Array.from(text, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('')
    ][i]()
  if (mode === 4) return punctuation(text, i, links, numbers)
  const separator = text.includes('\r\n') ? '\r\n' : text.includes('\r') && !text.includes('\n') ? '\r' : '\n'
  const suffix = /[\r\n]$/.test(text) ? separator : ''
  const lines = text.replace(/(?:\r\n?|\n)$/, '').split(/\r\n?|\n/)
  if (mode === 3)
    return (
      lines
        .map((line) =>
          line
            .split(/[^\p{L}\p{N}]+|(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u)
            .filter(Boolean)
            .map((word, n) =>
              i === 4 ? word.toUpperCase() : i === 1 || (!i && n) ? capital(word) : word.toLowerCase()
            )
            .join(i === 3 ? '-' : i >= 2 ? '_' : '')
        )
        .join(separator) + suffix
    )
  if (i === 5) return text.replace(/[^\S\r\n]+/g, '')
  if (i === 6) return text.replace(/[\r\n]/g, '')
  if (i === 3 && !text.trim()) return ''
  const output =
    i === 0
      ? [...new Set(lines)]
      : i === 1
        ? lines.sort()
        : i === 2
          ? lines.sort().reverse()
          : i === 3
            ? lines.filter((s) => s.trim())
            : i === 4
              ? lines.map((s) => s.trim())
              : lines.map((s, n) => n + 1 + '. ' + s)
  return output.join(separator) + suffix
}

export function stats(text: string) {
  let characters = 0,
    bytes = 0,
    lines = text ? 1 : 0,
    han = 0,
    english = 0,
    digits = 0,
    previous = ''
  for (const char of text) {
    characters++
    const cp = char.codePointAt(0)!
    bytes += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4
    if (char === '\r' || (char === '\n' && previous !== '\r')) lines++
    if (/[a-zA-Z]/.test(char)) english++
    else if (/\p{Nd}/u.test(char)) digits++
    else if (/\p{Script=Han}/u.test(char)) han++
    previous = char
  }
  return { characters, bytes, lines, han, english, digits }
}
