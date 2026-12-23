import { Fragment, memo, useLayoutEffect, useRef, type MouseEvent } from 'react'
import {
  ChevronRight,
  Box,
  Image,
  Layers,
  List,
  MousePointerClick,
  TextCursorInput,
  Type,
  SquareCheck
} from 'lucide-react'
import { ancestors, type Hierarchy, type Widget } from './layoutTree'
import { CopyValue } from './InspectorDetail'

function icon(n: Widget) {
  if (/EditText|TextField/.test(n.name)) return TextCursorInput
  if (/CheckBox|Switch|RadioButton/.test(n.name)) return SquareCheck
  if (/Image/.test(n.name)) return Image
  if (/Button/.test(n.name)) return MousePointerClick
  if (/Text/.test(n.name)) return Type
  if (/List|Recycler|Scroll/.test(n.name)) return List
  return n.children.length ? Layers : Box
}
function escapeXml(s: string) {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('\n', '&#10;')
    .replaceAll('\r', '&#13;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
const NodeLabel = memo(function NodeLabel({
  item,
  xml,
  attributes,
  open
}: {
  item: Widget
  xml: boolean
  attributes: boolean
  open: boolean
}) {
  const el = item.element
  const text = (el.getAttribute('text') || el.getAttribute('content-desc'))?.replace(/\s+/g, ' ')
  const Icon = icon(item)
  return (
    <>
      {xml ? (
        <span className="inspect-tag">&lt;node</span>
      ) : (
        <>
          <Icon size={14} />
          <span>{item.name}</span>
          {item.id && <span className="inspect-id">#{item.id.split('/').pop()}</span>}
          {text && <span className="inspect-text">“{text}”</span>}
        </>
      )}
      {(xml || attributes) &&
        Array.from(el.attributes).map(({ name, value }) => {
          const common = ['class', 'resource-id', 'text', 'content-desc'].includes(name)
          if (xml ? !attributes && (!common || !value) : common || !value) return null
          return (
            <span key={name} className="inspect-attribute">
              {' '}
              <span>{name}</span>=<span className="inspect-text">"{xml ? escapeXml(value) : value}"</span>
            </span>
          )
        })}
      {xml && <span className="inspect-tag">{!item.children.length ? '/>' : open ? '>' : '>…</node>'}</span>}
    </>
  )
})

type Props = {
  hierarchy: Hierarchy
  xml: boolean
  attributes: boolean
  selected?: Widget
  expanded: Set<string>
  results: Set<Widget>
  choose: (item: Widget) => void
  toggle: (item: Widget) => void
  menu: (e: MouseEvent, item: Widget) => void
  scroll: { current: { left: number; top: number } }
}
export function InspectorTree({
  hierarchy,
  xml,
  attributes,
  selected,
  expanded,
  results,
  choose,
  toggle,
  menu,
  scroll
}: Props) {
  const tree = useRef<HTMLDivElement>(null)
  const crumbs = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = tree.current!
    el.scrollTo(scroll.current.left, scroll.current.top)
  }, [hierarchy, scroll])
  useLayoutEffect(() => {
    const row = tree.current?.querySelector<HTMLElement>('[aria-selected=true]')
    if (row) {
      const target = row.querySelector('svg, .inspect-tag') ?? row
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth
  }, [selected, xml])
  function renderNode(n: Widget): React.ReactNode {
    const branch = n.children.length > 0
    const open = branch && expanded.has(n.key)
    const paddingLeft = 6 + (n.depth - 1 + (xml ? 1 : 0)) * 15
    return (
      <Fragment key={n.key}>
        <div
          role="treeitem"
          aria-level={n.depth}
          aria-expanded={branch ? open : undefined}
          tabIndex={n === selected || (!selected && n === hierarchy.nodes[0]) ? 0 : -1}
          className={'inspect-row' + (results.has(n) ? ' matched' : '')}
          style={{ paddingLeft }}
          aria-selected={n === selected}
          title={[n.type, n.id, n.element.getAttribute('text'), n.element.getAttribute('content-desc')]
            .filter(Boolean)
            .join('\n')}
          onClick={() => choose(n)}
          onDoubleClick={() => branch && toggle(n)}
          onContextMenu={(e) => menu(e, n)}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return
            if (e.key === 'Enter' || e.key === ' ') choose(n)
            else if (e.key === 'ArrowRight' && branch && !open) toggle(n)
            else if (e.key === 'ArrowLeft' && open) toggle(n)
            else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
              const rows = Array.from(tree.current!.querySelectorAll<HTMLElement>('[role=treeitem]'))
              const i = rows.indexOf(e.currentTarget)
              const next =
                e.key === 'ArrowLeft'
                  ? rows
                      .slice(0, i)
                      .reverse()
                      .find((r) => Number(r.ariaLevel) < n.depth)
                  : e.key === 'ArrowRight' && !open
                    ? undefined
                    : rows[i + (e.key === 'ArrowUp' ? -1 : 1)]
              next?.focus()
              next?.click()
            } else return
            e.preventDefault()
          }}
        >
          {branch ? (
            <button
              className="inspect-disclosure"
              tabIndex={-1}
              title={open ? '折叠' : '展开'}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                toggle(n)
              }}
            >
              <ChevronRight size={14} />
            </button>
          ) : (
            <span className="inspect-disclosure" />
          )}
          <NodeLabel item={n} xml={xml} attributes={attributes} open={open} />
        </div>
        {open && n.children.map(renderNode)}
        {xml && open && (
          <button
            className="inspect-close inspect-tag"
            style={{ paddingLeft: paddingLeft + 18 }}
            onClick={() => choose(n)}
            onContextMenu={(e) => menu(e, n)}
          >
            &lt;/node&gt;
          </button>
        )}
      </Fragment>
    )
  }
  return (
    <>
      <div
        className={'inspect-xml' + (xml ? ' xml-mode' : '')}
        ref={tree}
        role="tree"
        aria-label="组件树"
        onScroll={(e) => {
          scroll.current = { left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop }
        }}
      >
        <div className="inspect-rows">
          {xml && (
            <div className="inspect-tag">
              &lt;hierarchy
              {Array.from(
                hierarchy.root.attributes,
                (a) => ' ' + a.name + '="' + escapeXml(a.value) + '"'
              ).join('')}
              &gt;
            </div>
          )}
          {hierarchy.nodes.filter((n) => !n.parent).map(renderNode)}
          {xml && <div className="inspect-tag">&lt;/hierarchy&gt;</div>}
          {!hierarchy.nodes.length && <div className="inspect-status">当前窗口没有可用组件</div>}
        </div>
      </div>
      {selected && (
        <div className="inspect-crumbs" ref={crumbs}>
          {ancestors(selected).map((n) => (
            <Fragment key={n.key}>
              {n.parent && <ChevronRight size={12} />}
              <button title={n.type} aria-current={n === selected} onClick={() => choose(n)}>
                {n.name}
              </button>
            </Fragment>
          ))}
        </div>
      )}
      <div className="inspect-path">
        {selected ? <CopyValue value={selected.path} label="复制 XPath" /> : '未选择组件'}
      </div>
    </>
  )
}
