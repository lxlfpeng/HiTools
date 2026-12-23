import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ChevronDown, ChevronUp, ListCollapse, ListTree, Search } from 'lucide-react'
import { createPortal } from 'react-dom'
import LunaImageViewer from 'luna-image-viewer/react'
import type ImageViewer from 'luna-image-viewer'
import Split, { LunaSplitPaneItem as Pane } from 'luna-split-pane/react'
import 'luna-split-pane/css'
import { Menu, type Popup } from '../../components/widgets'
import type { useDevice } from './common'
import {
  attributesText,
  center,
  layersAt,
  restoreWidget,
  searchWidgets,
  type Hierarchy,
  type Widget
} from './layoutTree'
import { ScreenshotNavigator } from './ScreenshotNavigator'
import { WidgetHover, MeasurementLabels } from './MeasurementLabels'
import { InspectorDetail } from './InspectorDetail'
import { InspectorTree } from './InspectorTree'
import { widgetMenu } from './inspectorMenu'
import { InspectorTools, LocatorDialog, pointOnImage, type Tool } from './InspectorTools'
import { locatorCode, markSpacing } from './layoutDebug'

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
      xml: p.xml === true,
      english: p.english === true,
      weights: paneWeights(p.weights, p.version)
    }
  } catch {
    return { border: true, attribute: false, xml: false, english: false, weights: defaultWeights }
  }
}

function reveal(expanded: Set<string>, item?: Widget) {
  for (let n = item?.parent; n; n = n.parent) expanded.add(n.key)
}

type Props = {
  device: ReturnType<typeof useDevice>
  reading: boolean
  autoRefresh: () => void
  dpi?: number
  elapsed?: number
  captured?: number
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
  device,
  reading,
  autoRefresh,
  dpi,
  elapsed,
  captured,
  hierarchy,
  treeStatus,
  theme,
  viewer,
  leading,
  imageTools,
  dimensions
}: Props) {
  const [prefs, set] = useState(preferences)
  const [tool, setTool] = useState<Tool>()
  const [anchor, setAnchor] = useState<Widget>()
  const [dp, setDp] = useState(false)
  const [dialog, setDialog] = useState(false)
  const [popup, show] = useState<Popup>()
  const input = useRef<HTMLInputElement>(null)
  const scroll = useRef({ top: 0, left: 0 })
  const [tree, update] = useState<{
    source?: Hierarchy
    pending?: { image: HTMLImageElement; x: number; y: number }
    selected?: Widget
    expanded: Set<string>
    beforeSearch?: Set<string>
    query: string
    results: Widget[]
  }>({ expanded: new Set(), query: '', results: [] })
  const { query, results, expanded } = tree
  const pending = device.active && !tool && tree.pending?.image === image ? tree.pending : undefined
  // A new screenshot arrives before its XML. Do not paint or interact with the old tree in that gap.
  if (hierarchy && tree.source !== hierarchy) {
    const selected = pending
      ? layersAt(hierarchy.nodes, pending.x, pending.y)[0]
      : tree.selected && restoreWidget(tree.selected, hierarchy, tree.source?.xml === hierarchy.xml)
    const open = new Set(
      hierarchy.nodes
        .filter((n) => n.children.length && (tree.source ? expanded.has(n.key) : n.depth === 1))
        .map((n) => n.key)
    )
    reveal(open, selected)
    update({
      ...tree,
      source: hierarchy,
      pending: undefined,
      selected,
      expanded: open,
      results: searchWidgets(hierarchy.nodes, query)
    })
  } else if (tree.pending && (!pending || !reading)) {
    update({ ...tree, pending: undefined })
  }
  const current = hierarchy && tree.source === hierarchy ? tree.selected : undefined
  const code = useMemo(
    () => (current && hierarchy ? locatorCode(current, hierarchy) : undefined),
    [current, hierarchy]
  )
  const exportPng = (action: 'savePng' | 'copyPng', data: string) => device.run(action, data)
  function change(mode?: Tool) {
    setTool(mode)
    setAnchor(mode === 'measure' && current?.box ? current : undefined)
  }
  useEffect(() => {
    if (!device.active || !hierarchy) setDialog(false)
    setAnchor(undefined)
    setTool(undefined)
  }, [device.active, image])
  useEffect(() => {
    if (tool === 'measure' && !anchor && current?.box) setAnchor(current)
  }, [tool, anchor, current])
  const matches = useMemo(() => new Set(results), [results])
  const index = current ? results.indexOf(current) : -1

  function search(value: string) {
    update((old) => {
      const results = old.source ? searchWidgets(old.source.nodes, value) : []
      const beforeSearch = old.beforeSearch ?? old.expanded
      const expanded = new Set(beforeSearch)
      for (const n of results) reveal(expanded, n)
      const selected = results[0] ?? old.selected
      reveal(expanded, selected)
      return {
        ...old,
        query: value,
        results,
        selected,
        expanded,
        beforeSearch: value.trim() ? beforeSearch : undefined
      }
    })
  }
  function choose(item?: Widget) {
    update((old) => {
      const expanded = new Set(old.expanded)
      reveal(expanded, item)
      return { ...old, selected: item, expanded }
    })
  }
  function toggle(n: Widget) {
    update((old) => {
      const expanded = new Set(old.expanded)
      if (expanded.has(n.key)) expanded.delete(n.key)
      else expanded.add(n.key)
      return { ...old, expanded }
    })
  }
  function expand(open: boolean, root?: Widget) {
    if (!hierarchy) return
    update((old) => {
      const expanded = new Set(old.expanded)
      for (const n of hierarchy.nodes) {
        if (!n.children.length || (root && !root.element.contains(n.element))) continue
        if (open) expanded.add(n.key)
        else expanded.delete(n.key)
      }
      return { ...old, expanded }
    })
  }
  function navigate(delta: number) {
    if (!results.length) return
    const pos =
      index === -1 && delta < 0 ? results.length - 1 : (index + delta + results.length) % results.length
    choose(results[pos])
  }
  const copy = (value: string) =>
    device.perform(async () => {
      await window.desktop.copyText(value)
      return '已复制'
    })
  function context(
    e: { clientX: number; clientY: number; preventDefault: () => void },
    item: Widget,
    layers?: Widget[]
  ) {
    e.preventDefault()
    if (!hierarchy || device.busy) return
    choose(item)
    const hits = layers ?? (item.box ? layersAt(hierarchy.nodes, ...center(item.box)) : [])
    show(
      widgetMenu(
        { x: e.clientX, y: e.clientY },
        item,
        hits,
        image,
        choose,
        show,
        copy,
        exportPng,
        () => setDialog(true),
        (open) => expand(open, item)
      )
    )
  }
  const width = image.naturalWidth,
    height = image.naturalHeight
  // Reuse the canvas at unchanged resolution so the viewer retains pan, zoom and rotation.
  const canvas = useMemo(() => {
    const el = document.createElement('canvas')
    el.width = width
    el.height = height
    el.setAttribute('aria-label', '布局截图')
    return el
  }, [width, height])
  useEffect(() => {
    localStorage.setItem(settingsKey, JSON.stringify({ ...prefs, version: 2 }))
  }, [prefs])
  useEffect(() => show(undefined), [hierarchy, device.active])
  useEffect(() => {
    if (!device.active) return
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector('dialog[open],[role=dialog],.flat-overlay')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && input.current) {
        e.preventDefault()
        input.current.select()
      } else if (e.key === 'Escape' && tool) {
        e.preventDefault()
        change()
      } else if (e.key === 'Escape' && query) {
        e.preventDefault()
        search('')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [device.active, query, tool])
  useEffect(() => {
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(image, 0, 0)
    if (!hierarchy) return
    ctx.lineWidth = Math.max(2, width / 500)
    if (prefs.border) {
      ctx.strokeStyle = '#4fb155'
      for (const b of hierarchy.boxes.values()) ctx.strokeRect(b.x, b.y, b.width, b.height)
    }
    ctx.strokeStyle = '#ed9a00'
    for (const { box: b } of results) if (b) ctx.strokeRect(b.x, b.y, b.width, b.height)
    const b = current?.box
    if (b) {
      ctx.fillStyle = 'rgba(58,143,246,.25)'
      ctx.fillRect(b.x, b.y, b.width, b.height)
      ctx.strokeStyle = '#2686ff'
      ctx.strokeRect(b.x, b.y, b.width, b.height)
    }
    if (anchor?.box && tool === 'measure') markSpacing(ctx, anchor.box, anchor === current ? undefined : b)
  }, [canvas, width, height, image, hierarchy, current, prefs.border, results, anchor, tool])
  const onHit = useEffectEvent((e: MouseEvent, menu: boolean) => {
    const { x, y } = pointOnImage(e, canvas)
    if (!hierarchy) {
      if (reading && !menu && !tool) update((old) => ({ ...old, pending: { image, x, y } }))
      return
    }
    if (!menu && tool === 'color') return
    const hits = layersAt(hierarchy.nodes, x, y)
    if (menu) {
      if (hits.length) context(e, hits[0], hits)
    } else if (hits.length || !tool) choose(hits[0])
  })
  useEffect(() => {
    canvas.dataset.tool = tool ?? 'select'
  }, [canvas, tool])
  useEffect(() => {
    const area = canvas.parentElement
    if (!area || !device.active) return

    function space(e: KeyboardEvent) {
      if (e.code !== 'Space' || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest('input, textarea, select, [role=dialog]'))
      )
        return
      if (!area?.matches(':hover') || document.querySelector('dialog[open], .flat-overlay')) return
      e.preventDefault()
      canvas.dataset.panReady = ''
    }
    function release(e?: Event) {
      if (!(e instanceof KeyboardEvent) || e.code === 'Space') delete canvas.dataset.panReady
    }
    function resetPan() {
      delete canvas.dataset.panning
    }
    // Only pass an explicit pan gesture to Luna, including in the image margins.
    function press(e: PointerEvent) {
      if (e.button === 0 && canvas.hasAttribute('data-pan-ready')) {
        canvas.dataset.panning = ''
        canvas.setPointerCapture(e.pointerId)
        return
      }
      if (e.target !== canvas) e.stopPropagation()
    }
    canvas.onpointerdown = (e) => {
      if (canvas.hasAttribute('data-panning')) return
      e.stopPropagation()
      if (e.button !== 0) return
      e.preventDefault()
      onHit(e, false)
    }
    canvas.onlostpointercapture = resetPan
    canvas.oncontextmenu = (e) => {
      e.preventDefault()
      onHit(e, true)
    }
    area.addEventListener('pointerdown', press, true)
    window.addEventListener('keydown', space)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', release)
    return () => {
      area.removeEventListener('pointerdown', press, true)
      window.removeEventListener('keydown', space)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', release)
      release()
      resetPan()
      canvas.onpointerdown = null
      canvas.onlostpointercapture = null
      canvas.oncontextmenu = null
    }
  }, [canvas, device.active])
  return (
    <>
      <div className="device-toolbar">
        {leading}
        <i />
        <button disabled={!hierarchy} title="全部展开" onClick={() => expand(true)}>
          <ListTree />
        </button>
        <button disabled={!hierarchy} title="全部折叠" onClick={() => expand(false)}>
          <ListCollapse />
        </button>
        <select
          aria-label="组件树模式"
          value={prefs.xml ? 'xml' : 'compact'}
          onChange={(e) => set({ ...prefs, xml: e.target.value === 'xml' })}
        >
          <option value="compact">精简树</option>
          <option value="xml">XML</option>
        </select>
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
        <span className="inspect-size" title={String(dimensions)}>
          {dimensions}
        </span>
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
            {device.active && (!tool || tool === 'measure') && hierarchy && (
              <WidgetHover
                key={tool ?? 'select'}
                label={tool ? '测量候选组件' : '待选组件'}
                canvas={canvas}
                nodes={hierarchy.nodes}
                anchor={anchor}
                current={current}
              />
            )}
            {tool === 'measure' && hierarchy && anchor?.box && (
              <MeasurementLabels
                canvas={canvas}
                anchor={anchor.box}
                target={current === anchor ? undefined : current?.box}
                dpi={dp ? dpi : undefined}
              />
            )}
            {device.active && <ScreenshotNavigator image={image} canvas={canvas} viewer={viewer} />}
          </Pane>
          <Pane minSize={200} weight={prefs.weights[1]} className="inspect-tree">
            {!hierarchy ? (
              <div className="inspect-status" role="status">
                {pending && reading ? '已记录点击位置，正在读取组件树…' : treeStatus}
              </div>
            ) : (
              <>
                <div className="inspect-search">
                  <Search size={14} />
                  <input
                    type="search"
                    ref={input}
                    aria-label="搜索组件或属性"
                    placeholder="搜索组件或属性"
                    title="支持 id:、text:、class:、desc:、package:、clickable:true 等，按 Enter 或 Shift+Enter 切换"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        navigate(e.shiftKey ? -1 : 1)
                      }
                    }}
                  />
                  {!!query.trim() && (
                    <>
                      <span role="status">
                        {index + 1}/{results.length}
                      </span>
                      <button title="上一个匹配项" disabled={!results.length} onClick={() => navigate(-1)}>
                        <ChevronUp size={15} />
                      </button>
                      <button title="下一个匹配项" disabled={!results.length} onClick={() => navigate(1)}>
                        <ChevronDown size={15} />
                      </button>
                    </>
                  )}
                </div>
                {!!query.trim() && !results.length && <div className="inspect-empty">没有匹配的组件</div>}
                <InspectorTree
                  hierarchy={hierarchy}
                  xml={prefs.xml}
                  attributes={prefs.attribute}
                  selected={current}
                  expanded={expanded}
                  results={matches}
                  choose={choose}
                  toggle={toggle}
                  menu={context}
                  scroll={scroll}
                />
              </>
            )}
          </Pane>
          <Pane minSize={210} weight={prefs.weights[2]} className="inspect-attrs">
            <InspectorDetail
              dpi={dp ? dpi : undefined}
              selector={code?.selector}
              exportPng={exportPng}
              showCode={() => setDialog(true)}
              selected={current}
              hierarchy={hierarchy}
              image={image}
              elapsed={elapsed}
              captured={captured}
              english={prefs.english}
              toggleLanguage={() => set({ ...prefs, english: !prefs.english })}
              clear={() => choose(undefined)}
              copyAll={() => current && copy(attributesText(current))}
            />
          </Pane>
        </Split>
      </div>
      <InspectorTools
        canvas={canvas}
        image={image}
        active={device.active}
        tool={tool}
        change={change}
        dpi={dpi}
        dp={dp}
        setDp={setDp}
        anchor={anchor}
        current={current}
        copy={copy}
        reading={reading}
        paused={device.busy || !!popup || dialog}
        autoRefresh={autoRefresh}
      />
      {dialog && code && device.active && (
        <LocatorDialog code={code} close={() => setDialog(false)} copy={copy} />
      )}
      {popup &&
        hierarchy &&
        device.active &&
        createPortal(<Menu popup={popup} close={() => show(undefined)} />, document.querySelector('.shell')!)}
    </>
  )
}
