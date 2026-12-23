import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Check, Copy, ListCollapse, ListTree, X } from 'lucide-react'
import LunaDomViewer from 'luna-dom-viewer/react'
import type DomViewer from 'luna-dom-viewer'
import 'luna-dom-viewer/css'
import LunaImageViewer from 'luna-image-viewer/react'
import type ImageViewer from 'luna-image-viewer'
import Split, { LunaSplitPaneItem as Pane } from 'luna-split-pane/react'
import 'luna-split-pane/css'
import { Filter, matches } from './common'

type Box = { element: Element; x: number; y: number; width: number; height: number }
export type Hierarchy = { id: string; xml: string; root: Element; boxes: Map<Element, Box> }

// The display tree has class names, but Android writes all widgets as <node>.
function xmlPath(element: Element) {
  const steps: string[] = []
  let node = element
  while (node.parentElement) {
    const id = node.getAttribute('id')
    if (id) return '//*[@resource-id="' + id + '"]' + steps.join('')
    const siblings = node.parentElement.children
    steps.unshift('/node[' + (Array.prototype.indexOf.call(siblings, node) + 1) + ']')
    node = node.parentElement
  }
  return '/hierarchy' + steps.join('')
}

// The display tree uses Android class names, while export always uses the untouched XML.
export function parseHierarchy(xml: string): Hierarchy {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.documentElement.tagName !== 'hierarchy' || doc.querySelector('parsererror'))
    throw Error('无法解析设备布局')
  const nodes = Array.from(doc.querySelectorAll('node'))
  const counts = new Map<string, number>()
  const boxes = new Map<Element, Box>()
  for (const node of nodes) {
    const id = node.getAttribute('resource-id')
    if (id) counts.set(id, (counts.get(id) || 0) + 1)
  }
  for (const node of nodes) {
    const name = node.getAttribute('class') || 'node'
    // Nested Java classes can contain '$', which is not an XML tag character.
    const element = doc.createElement(/^[a-zA-Z_][\w.-]*$/.test(name) ? name : 'node')
    for (const attr of node.attributes) element.setAttribute(attr.name, attr.value)
    element.removeAttribute('id')
    const id = element.getAttribute('resource-id')
    if (id && !id.includes('"') && counts.get(id) === 1) element.setAttribute('id', id)
    const bounds = element.getAttribute('bounds')?.match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/)
    if (bounds) {
      const [, x, y, r, b] = bounds.map(Number)
      boxes.set(element, { element, x, y, width: r - x, height: b - y })
    }
    element.append(...Array.from(node.children))
    const text = element.getAttribute('text')
    if (text && !element.childElementCount) element.textContent = text
    node.replaceWith(element)
  }
  return { id: crypto.randomUUID(), xml, root: doc.documentElement, boxes }
}

function CopyValue({ value, children }: { value: string; children?: ReactNode }) {
  const [copied, set] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => set(false), 1000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button
      className="inspect-copy"
      title={value}
      onClick={async () => {
        await window.desktop.copyText(value)
        set(true)
      }}
    >
      <span>{children ?? value}</span>
      {copied ? <Check size={13} /> : <Copy size={13} />}
    </button>
  )
}
function Detail({ selected, box }: { selected?: Element; box?: Box }) {
  if (!selected) return <div className="device-placeholder">未选择组件</div>
  const cls = selected.getAttribute('class') || selected.tagName
  return (
    <div className="inspect-detail">
      <div className="inspect-class">
        <CopyValue value={cls} />
      </div>
      {box && (
        <div className="inspect-box">
          <span>{box.y}</span>
          <span>{box.x}</span>
          <strong>
            {box.width} × {box.height}
          </strong>
          <span>{box.x + box.width}</span>
          <span>{box.y + box.height}</span>
        </div>
      )}
      <div className="adb-attrs">
        <table>
          <tbody>
            {Array.from(selected.attributes)
              .filter((a) => a.value && !['id', 'class'].includes(a.name))
              .map(({ name, value }) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td>
                    <CopyValue value={value}>
                      {value === 'true' ? (
                        <Check size={14} color="var(--success)" />
                      ) : value === 'false' ? (
                        <X size={14} color="var(--error)" />
                      ) : (
                        value
                      )}
                    </CopyValue>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
const settingsKey = 'adb.layout.options'
const defaultWeights = [35, 40, 25]

function paneWeights(weights: unknown, version?: number): number[] {
  if (!Array.isArray(weights) || weights.length !== 3 || !weights.every((n) => Number.isFinite(n) && n > 0))
    return defaultWeights
  if (version === 2) return weights

  // Older versions stored tree, screenshot, attributes, including the untouched default.
  const [tree, screen, attrs] = weights
  return tree === 30 && screen === 70 && attrs === 30 ? defaultWeights : [screen, tree, attrs]
}

function preferences() {
  try {
    const p = JSON.parse(localStorage.getItem(settingsKey) || '{}')
    return {
      border: p.border !== false,
      attribute: p.attribute === true,
      weights: paneWeights(p.weights, p.version)
    }
  } catch {
    return { border: true, attribute: false, weights: defaultWeights }
  }
}

type Props = {
  image: HTMLImageElement
  hierarchy?: Hierarchy
  treeStatus: string
  theme: string
  viewer: RefObject<ImageViewer | null>
  leading: ReactNode
  imageTools: ReactNode
  dimensions: ReactNode
}
export function Inspector({
  image,
  hierarchy,
  treeStatus,
  theme,
  viewer,
  leading,
  imageTools,
  dimensions
}: Props) {
  const [prefs, set] = useState(preferences)
  const [query, search] = useState('')
  const [selected, select] = useState<Element>()
  const tree = useRef<DomViewer | null>(null)
  const current = selected && hierarchy?.root.contains(selected) ? selected : undefined
  const path = current ? xmlPath(current) : ''
  const canvas = useMemo(() => {
    const el = document.createElement('canvas')
    el.width = image.naturalWidth
    el.height = image.naturalHeight
    el.setAttribute('aria-label', '布局截图')
    return el
  }, [image])
  useEffect(() => {
    localStorage.setItem(settingsKey, JSON.stringify({ ...prefs, version: 2 }))
  }, [prefs])
  useEffect(() => {
    search('')
    select(undefined)
  }, [hierarchy])
  useEffect(() => {
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0)
    if (hierarchy && prefs.border) {
      ctx.strokeStyle = '#4fb155'
      ctx.lineWidth = 2
      for (const b of hierarchy.boxes.values()) ctx.strokeRect(b.x, b.y, b.width, b.height)
    }
    const b = current && hierarchy?.boxes.get(current)
    if (b) {
      ctx.fillStyle = 'rgba(147,196,125,.55)'
      ctx.fillRect(b.x, b.y, b.width, b.height)
    }
  }, [canvas, image, hierarchy, current, prefs.border])
  function choose(element: Element) {
    search('')
    select(element)
    tree.current?.select(element)
  }
  useEffect(() => {
    if (!hierarchy) return
    let down: PointerEvent | undefined
    canvas.onpointerdown = (e) => {
      down = e
    }
    canvas.onpointerup = (e) => {
      if (!down || e.button !== 0 || Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 4)
        return
      const x = (e.offsetX * canvas.width) / canvas.clientWidth,
        y = (e.offsetY * canvas.height) / canvas.clientHeight
      let best: Box | undefined
      for (const b of hierarchy.boxes.values()) {
        if (
          b.x <= x &&
          b.y <= y &&
          x < b.x + b.width &&
          y < b.y + b.height &&
          (!best || b.width * b.height <= best.width * best.height)
        )
          best = b
      }
      if (best) choose(best.element)
    }
    return () => {
      canvas.onpointerdown = null
      canvas.onpointerup = null
    }
  }, [canvas, hierarchy])
  const results = useMemo(
    () =>
      hierarchy && query.trim()
        ? Array.from(hierarchy.root.querySelectorAll('*')).filter((el) =>
            matches(Array.from(el.attributes, (a) => a.name + ' ' + a.value).join(' '), query)
          )
        : [],
    [query, hierarchy]
  )
  return (
    <>
      <div className="device-toolbar">
        {leading}
        <i />
        <button disabled={!hierarchy} title="全部展开" onClick={() => tree.current?.expand(true)}>
          <ListTree />
        </button>
        <button disabled={!hierarchy} title="全部折叠" onClick={() => tree.current?.collapse(true)}>
          <ListCollapse />
        </button>
        <label>
          <input
            type="checkbox"
            checked={prefs.attribute}
            onChange={(e) => set({ ...prefs, attribute: e.target.checked })}
          />
          显示属性
        </label>
        <i />
        {imageTools}
        <label>
          <input
            type="checkbox"
            checked={prefs.border}
            onChange={(e) => set({ ...prefs, border: e.target.checked })}
          />
          显示边框
        </label>
        <span className="spacer" />
        {dimensions}
      </div>
      <div className="device-panes">
        <Split onResize={(weights) => set((old) => ({ ...old, weights }))}>
          <Pane minSize={150} weight={prefs.weights[0]} className="capture-view">
            <LunaImageViewer
              theme={theme}
              image={canvas}
              onCreate={(v) => {
                viewer.current = v
              }}
            />
          </Pane>
          <Pane minSize={200} weight={prefs.weights[1]} className="inspect-tree">
            {!hierarchy ? (
              <div className="inspect-status" role="status">
                {treeStatus}
              </div>
            ) : (
              <>
                <Filter value={query} set={search} placeholder="搜索组件或属性" />
                <div className="inspect-xml" hidden={!!query.trim()}>
                  <LunaDomViewer
                    key={hierarchy.id + String(prefs.attribute)}
                    node={hierarchy.root}
                    theme={theme}
                    observe={false}
                    lowerCaseTagName={false}
                    ignoreAttr={(el: Element, name: string, value: string) =>
                      !value ||
                      name === 'id' ||
                      name === 'text' ||
                      (name === 'class' && value === el.tagName) ||
                      (!prefs.attribute && !['resource-id', 'content-desc', 'class'].includes(name))
                    }
                    onCreate={(v) => {
                      tree.current = v
                      v.expand()
                      if (current) v.select(current)
                    }}
                    onSelect={(n) => select(n instanceof Element ? n : n.parentElement || undefined)}
                  />
                </div>
                {query.trim() && (
                  <div className="inspect-results">
                    {results.map((el, i) => (
                      <button key={i} onClick={() => choose(el)}>
                        {el.getAttribute('class') || el.tagName}{' '}
                        {el.getAttribute('text') ||
                          el.getAttribute('resource-id') ||
                          el.getAttribute('content-desc')}
                      </button>
                    ))}
                    {!results.length && '没有匹配的组件'}
                  </div>
                )}
                <div className="inspect-path">{path ? <CopyValue value={path} /> : '未选择组件'}</div>
              </>
            )}
          </Pane>
          <Pane minSize={210} weight={prefs.weights[2]} className="inspect-attrs">
            <Detail selected={current} box={current && hierarchy?.boxes.get(current)} />
          </Pane>
        </Split>
      </div>
    </>
  )
}
