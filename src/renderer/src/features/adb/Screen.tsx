import { useState, useMemo, useEffect, useRef, type MouseEvent } from 'react'
import {
  ZoomIn,
  ZoomOut,
  RotateCw,
  RotateCcw,
  Maximize,
  Download,
  RefreshCw,
  ChevronRight,
  ChevronDown
} from 'lucide-react'
import { Filter, matches, Status, useRead } from './common'

function parse(xml?: string) {
  if (!xml) return []
  const dom = new DOMParser().parseFromString(xml, 'application/xml')
  const index = new Map<Element, number>()
  return Array.from(dom.querySelectorAll('node'), (element, i) => {
    const attr = (name: string) => element.getAttribute(name) || ''
    index.set(element, i)
    const ancestors: number[] = []
    for (let p = element.parentElement; p && index.has(p); p = p.parentElement) ancestors.push(index.get(p)!)
    const [x, y, right, bottom] = (attr('bounds').match(/-?\d+/g) || []).map(Number)
    const title =
      attr('class').split('.').at(-1) +
      '  ' +
      (attr('text') || attr('content-desc') || attr('resource-id').split('/').at(-1) || '')
    return {
      i,
      title,
      ancestors,
      branch: element.childElementCount > 0,
      x,
      y,
      width: right - x,
      height: bottom - y,
      attrs: Array.from(element.attributes, (a) => [a.name, a.value])
    }
  })
}

export function Layout() {
  return <Screen layout />
}
export function Screen({ layout = false }: { layout?: boolean }) {
  const s = useRead(layout ? 'layout' : 'screenshot')
  const image = useRef<HTMLImageElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const tree = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(0)
  const [turn, rotate] = useState(0)
  const [border, showBorder] = useState(false)
  const [size, setSize] = useState([0, 0])
  const [screen, setScreen] = useState([1, 1])
  const [query, setQuery] = useState('')
  const [id, select] = useState(-1)
  const [collapsed, setCollapsed] = useState(new Set<number>())
  const nodes = useMemo(() => parse(s.data?.xml), [s.data])
  const node = nodes[id]
  useEffect(() => {
    select(-1)
    setCollapsed(new Set())
    setQuery('')
  }, [nodes])
  useEffect(() => {
    const view = viewport.current!
    const ob = new ResizeObserver(() => setSize([view.clientWidth, view.clientHeight]))
    ob.observe(view)
    return () => ob.disconnect()
  }, [])
  const [w, h] = screen
  const [width, height] = turn % 2 ? [h, w] : [w, h]
  const scale = zoom || Math.max(0.001, Math.min((size[0] - 24) / width, (size[1] - 24) / height))
  function reset() {
    setZoom(0)
    rotate(0)
  }
  function pick(e: MouseEvent<SVGSVGElement>) {
    const matrix = e.currentTarget.getScreenCTM()
    if (!matrix) return
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    // Accessibility overlays can cover the whole screen. Prefer the smallest containing view.
    const hit = nodes
      .filter((n) => x >= n.x && x < n.x + n.width && y >= n.y && y < n.y + n.height)
      .sort(
        (a, b) =>
          a.width * a.height - b.width * b.height || b.ancestors.length - a.ancestors.length || b.i - a.i
      )[0]
    if (!hit) return
    select(hit.i)
    setQuery('')
    setCollapsed((old) => new Set([...old].filter((id) => !hit.ancestors.includes(id))))
    requestAnimationFrame(() =>
      tree.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
    )
  }
  function save() {
    if (!s.data || !image.current) return
    if (turn % 4 === 0) return s.run('savePng', s.data.image)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const c = canvas.getContext('2d')!
    c.translate(width / 2, height / 2)
    c.rotate((turn * Math.PI) / 2)
    c.drawImage(image.current, -w / 2, -h / 2)
    return s.run('savePng', canvas.toDataURL())
  }

  return (
    <>
      <div className="adb-bar">
        <button disabled={s.reading} onClick={s.refresh}>
          <RefreshCw size={15} />
          {layout ? '刷新布局' : '重新截屏'}
        </button>
        <button disabled={!s.data || s.busy} onClick={save}>
          <Download size={15} />
          保存
        </button>
        <button title="放大" onClick={() => setZoom(Math.min(4, scale * 1.25))}>
          <ZoomIn size={15} />
        </button>
        <button title="缩小" onClick={() => setZoom(Math.max(0.02, scale / 1.25))}>
          <ZoomOut size={15} />
        </button>
        <button title="实际大小" onClick={() => setZoom(1)}>
          1:1
        </button>
        <button title="向左旋转" onClick={() => rotate(turn - 1)}>
          <RotateCcw size={15} />
        </button>
        <button title="向右旋转" onClick={() => rotate(turn + 1)}>
          <RotateCw size={15} />
        </button>
        <button title="适应窗口" onClick={reset}>
          <Maximize size={15} />
        </button>
        {layout && (
          <label>
            <input type="checkbox" checked={border} onChange={(e) => showBorder(e.target.checked)} />
            显示边框
          </label>
        )}
      </div>
      <div className="adb-split">
        <div ref={viewport} className="adb-screen">
          {s.data ? (
            <div className="adb-image" style={{ width: width * scale, height: height * scale }}>
              <div
                style={{
                  width: w * scale,
                  height: h * scale,
                  transform: 'translate(-50%,-50%) rotate(' + turn * 90 + 'deg)'
                }}
              >
                <img
                  ref={image}
                  src={s.data.image}
                  alt="设备截图"
                  onLoad={(e) => setScreen([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])}
                />
                {layout && (
                  <svg viewBox={'0 0 ' + w + ' ' + h} onClick={pick}>
                    {border &&
                      nodes
                        .filter((n) => n.width > 0 && n.height > 0)
                        .map((n) => (
                          <rect
                            key={n.i}
                            x={n.x}
                            y={n.y}
                            width={n.width}
                            height={n.height}
                            stroke="#178df9"
                            vectorEffect="non-scaling-stroke"
                            fill="none"
                          />
                        ))}
                    {node && (
                      <rect
                        x={node.x}
                        y={node.y}
                        width={node.width}
                        height={node.height}
                        stroke="#ff643a"
                        vectorEffect="non-scaling-stroke"
                        fill="#ff643a33"
                      />
                    )}
                  </svg>
                )}
              </div>
            </div>
          ) : (
            <p className="adb-placeholder">{s.error || '正在截取屏幕…'}</p>
          )}
        </div>
        {layout && (
          <div className="adb-inspector">
            <div className="adb-bar">
              <Filter value={query} set={setQuery} placeholder="搜索组件或属性" />
              <button onClick={() => setCollapsed(new Set())}>展开</button>
              <button onClick={() => setCollapsed(new Set(nodes.map((n) => n.i)))}>折叠</button>
              <button
                disabled={!s.data?.xml}
                onClick={() => window.desktop.saveText(s.data!.xml!, 'layout.xml')}
              >
                保存 XML
              </button>
            </div>
            <div className="adb-tree" ref={tree} role="tree">
              {nodes
                .filter((n) =>
                  query
                    ? matches(n.attrs.flat().join(' '), query)
                    : !n.ancestors.some((i) => collapsed.has(i))
                )
                .map((n) => (
                  <div
                    key={n.i}
                    role="treeitem"
                    aria-selected={n.i === id}
                    style={{ paddingLeft: query ? 2 : 4 + n.ancestors.length * 13 }}
                  >
                    <button
                      disabled={!n.branch}
                      onClick={() => {
                        const next = new Set(collapsed)
                        if (next.has(n.i)) next.delete(n.i)
                        else next.add(n.i)
                        setCollapsed(next)
                      }}
                    >
                      {n.branch &&
                        (collapsed.has(n.i) ? <ChevronRight size={14} /> : <ChevronDown size={14} />)}
                    </button>
                    <button onClick={() => select(n.i)}>{n.title}</button>
                  </div>
                ))}
            </div>
            <div className="adb-attrs">
              {node ? (
                <table>
                  <tbody>
                    {node.attrs.map(([key, value]) => (
                      <tr key={key}>
                        <td>{key}</td>
                        <td>{value || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="adb-placeholder">点击截图或组件查看属性</p>
              )}
            </div>
          </div>
        )}
      </div>
      <Status state={s}>
        {s.data
          ? width +
            ' × ' +
            height +
            '　' +
            Math.round(scale * 100) +
            '%' +
            (layout ? '　' + nodes.length + ' 个组件' : '')
          : ''}
      </Status>
    </>
  )
}
