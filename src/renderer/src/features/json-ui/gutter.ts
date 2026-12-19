import { foldGutter, foldedRanges, syntaxTree } from '@codemirror/language'
import { highlightTree } from '@lezer/highlight'
import { colors } from './colors'
import { highlightActiveLineGutter, lineNumbers, ViewPlugin, EditorView } from '@codemirror/view'

function chevron(open: boolean) {
  const marker = document.createElement('button')
  marker.type = 'button'
  marker.tabIndex = -1
  marker.className = 'fold-arrow'
  marker.setAttribute('aria-label', open ? '折叠' : '展开')
  marker.setAttribute('aria-expanded', String(open))
  // Let CodeMirror handle the native button click exactly once. Capture
  // keeps a release just past the narrow gutter attached to this button.
  let outside = false
  marker.onpointerdown = (e) => {
    outside = false
    if (e.button !== 0 || !e.isPrimary || e.ctrlKey) return
    e.preventDefault()
    marker.setPointerCapture(e.pointerId)
  }
  marker.onpointerup = (e) => {
    if (!marker.hasPointerCapture(e.pointerId)) return
    // pointerup preserves fractional pixels at row boundaries. Chromium
    // rounds click coordinates, which can put a release back in the row.
    const { top, bottom, left, right } = marker.getBoundingClientRect()
    outside = e.clientY < top || e.clientY >= bottom || e.clientX < left - 3 || e.clientX >= right + 3
  }
  marker.onclick = (e) => {
    if (e.ctrlKey || e.button !== 0 || (outside && e.detail !== 0)) e.stopPropagation()
  }
  return marker
}

const preview = ViewPlugin.define((view) => {
  let timer: number | undefined
  let bubble: HTMLElement | undefined
  function hide() {
    clearTimeout(timer)
    bubble?.remove()
    bubble = undefined
  }
  return {
    show(marker: HTMLElement, from: number, to: number) {
      hide()
      timer = window.setTimeout(() => {
        if (!marker.isConnected || !marker.matches(':hover')) return
        bubble = makePreview(view, from, to)
        view.dom.append(bubble)
        const rect = marker.getBoundingClientRect()
        bubble.style.left = Math.max(0, Math.min(innerWidth - bubble.offsetWidth - 4, rect.right + 5)) + 'px'
        bubble.style.top = Math.max(0, Math.min(innerHeight - bubble.offsetHeight - 4, rect.bottom)) + 'px'
      }, 500)
    },
    hide,
    update(update) {
      if (update.docChanged || update.viewportChanged || update.selectionSet || update.geometryChanged) hide()
    },
    destroy: hide
  }
})
function makePreview(view: EditorView, from: number, to: number) {
  const tip = document.createElement('div')
  tip.className = 'fold-preview'
  tip.setAttribute('role', 'tooltip')
  let offset = from
  const { doc } = view.state
  highlightTree(
    syntaxTree(view.state),
    colors,
    (a, b, style) => {
      if (a > offset) tip.append(doc.sliceString(offset, a))
      const span = document.createElement('span')
      span.className = style
      span.textContent = doc.sliceString(a, b)
      tip.append(span)
      offset = b
    },
    from,
    to
  )
  if (offset < to) tip.append(doc.sliceString(offset, to))
  return tip
}

export const jsonGutter = [
  preview,
  EditorView.domEventHandlers({
    scroll: (_event, view) => {
      view.plugin(preview)?.hide()
    }
  }),
  lineNumbers(),
  highlightActiveLineGutter(),
  foldGutter({
    markerDOM: chevron,
    domEventHandlers: {
      click: (_view, _line, event) => !(event.target instanceof HTMLButtonElement),
      mouseout(view) {
        view.plugin(preview)?.hide()
        return false
      },
      pointerdown(view) {
        view.plugin(preview)?.hide()
        return false
      },
      mouseover(view, line, event) {
        const marker = event.target
        if (marker instanceof HTMLButtonElement && marker.getAttribute('aria-expanded') === 'false') {
          const doc = view.state.doc
          const start = doc.lineAt(line.from)
          foldedRanges(view.state).between(start.from, start.to, (from, to) => {
            if (from < start.from || from > start.to) return
            const end = doc.line(Math.min(start.number + 25, doc.lineAt(to).number))
            view.plugin(preview)?.show(marker, start.from, Math.min(end.to, start.from + 4096))
            return false
          })
        }
        return false
      }
    }
  })
]
