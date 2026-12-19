import { RangeSetBuilder } from '@codemirror/state'
import { Decoration, type EditorView, ViewPlugin } from '@codemirror/view'
import { syntaxTree, HighlightStyle } from '@codemirror/language'
import { tags, highlightTree } from '@lezer/highlight'
export const colors = HighlightStyle.define([
  { tag: tags.propertyName, class: 'syntax-key' },
  { tag: tags.string, class: 'syntax-string' },
  { tag: tags.number, class: 'syntax-number' },
  { tag: [tags.bool, tags.null], class: 'syntax-literal' },
  // RSyntaxTextArea leaves commas and colons in the editor foreground.
  { tag: tags.bracket, class: 'syntax-symbol' }
])
// Match JsonTokenMaker's per-line cut-off. Skip the expensive token walk for
// long lines, but keep the parse tree for folding and bracket navigation.
const maxLine = 16 * 1024
function visibleColors(view: EditorView) {
  const { doc } = view.state
  const tree = syntaxTree(view.state)
  const marks = new RangeSetBuilder<Decoration>()
  const cache = new Map<string, Decoration>()
  function paint(from: number, to: number) {
    if (from >= to) return
    highlightTree(
      tree,
      colors,
      (start, end, style) => {
        let mark = cache.get(style)
        if (!mark) {
          mark = Decoration.mark({ class: style })
          cache.set(style, mark)
        }
        marks.add(start, end, mark)
      },
      from,
      to
    )
  }
  for (const range of view.visibleRanges) {
    let start = range.from
    for (let pos = start; pos < range.to;) {
      const line = doc.lineAt(pos)
      if (line.length > maxLine) {
        paint(start, line.from)
        start = line.to + 1
      }
      pos = line.to + 1
    }
    paint(start, range.to)
  }
  return marks.finish()
}
export const colorPlugin = ViewPlugin.define(
  (view) => ({
    decorations: visibleColors(view),
    update(update) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      )
        this.decorations = visibleColors(update.view)
    }
  }),
  { decorations: (v) => v.decorations }
)
