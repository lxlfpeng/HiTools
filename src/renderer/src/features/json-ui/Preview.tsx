import { clipboardText, copyText } from './clipboard'
import { NodeTable, singleLine } from './NodeTable'
import { rowHeight, rowIndex, useTreeRows } from './treeRows'
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { SearchIcon, useSearchToolbar } from './SearchToolbar'
import type { EditorView } from '@codemirror/view'
import {
  branch,
  copyNode,
  displayValue,
  nodeAt,
  pageSize,
  serialize,
  type JsonNode,
  type Scope
} from '../formatJson'
import { showHit } from './editor'
import { at, Split, type Action, type Popup } from '../../components/widgets'
import objectIcon from './o.gif'
import numberIcon from './n.gif'
import textIcon from './v.gif'
import nullIcon from './k.gif'

const empty: JsonNode = {
  key: 'JSON',
  kind: 'object',
  children: [],
  from: 0,
  to: 0,
  keyFrom: -1,
  keyTo: -1,
  value: ''
}
const images = { object: objectIcon, number: numberIcon, string: textIcon, boolean: textIcon, null: nullIcon }
function caption(node: JsonNode) {
  const key = node.key
  if (node.kind === 'object' || node.kind === 'array') return key
  return key + ' : ' + (node.kind === 'string' ? serialize(node) : displayValue(node))
}

type TreeSelection = { nodes: Set<JsonNode>; anchor: JsonNode; lead: JsonNode }

function single(node: JsonNode): TreeSelection {
  return { nodes: new Set([node]), anchor: node, lead: node }
}

export function usePreviewSearch() {
  const [query, setQuery] = useState('')
  const [sensitive, setCase] = useState(false)
  const [scope, setScope] = useState<Scope>('全部')
  return { query, setQuery, sensitive, setCase, scope, setScope }
}

export type PreviewHandle = { setRoot: (root: JsonNode | null) => void }
interface Props {
  view: RefObject<EditorView | null>
  ref: RefObject<PreviewHandle | null>
  search: ReturnType<typeof usePreviewSearch>
  revision: number
  show: (p: Popup) => void
}
export function Preview({ view, ref, revision, search, show }: Props) {
  const [root, setRoot] = useState<JsonNode | null>(null)
  useImperativeHandle(ref, () => ({ setRoot }), [])
  const tree = useRef<HTMLDivElement>(null)
  const { open, rows, rebuild } = useTreeRows(root ?? empty)
  const [selection, setSelection] = useState<TreeSelection>()
  // JTable displays JTree's first selected path, even when the keyboard
  // lead is at the opposite end of a range.
  const lead = selection?.lead
  function select(node: JsonNode, extend = false, toggle = false) {
    if (selection && extend) {
      const a = rowIndex(rows, selection.anchor)
      const b = rowIndex(rows, node)
      if (a >= 0 && b >= 0) {
        const nodes = toggle ? new Set(selection.nodes) : new Set<JsonNode>()
        for (let i = Math.min(a, b); i <= Math.max(a, b); i++) nodes.add(rows[i].node)
        // JTable only resets on a TreeSelectionEvent. Moving the lead
        // within the same set of paths must not invalidate the detail rows.
        const unchanged =
          nodes.size === selection.nodes.size && [...nodes].every((n) => selection.nodes.has(n))
        setSelection({ nodes: unchanged ? selection.nodes : nodes, anchor: selection.anchor, lead: node })
        return
      }
    }
    if (selection && toggle) {
      const nodes = new Set(selection.nodes)
      if (!nodes.delete(node)) nodes.add(node)
      setSelection(nodes.size ? { nodes, anchor: node, lead: node } : undefined)
    } else if (selection?.nodes.size !== 1 || !selection.nodes.has(node)) setSelection(single(node))
  }
  const { query, setQuery, sensitive, setCase, scope, setScope } = search
  // Navigating to the same result must reveal it again after a manual collapse.
  const [navigation, navigate] = useState({ index: 0 })
  const { index } = navigation
  const [scroll, setScroll] = useState(0)
  const [height, setHeight] = useState(750)
  const { bar, counter, scopeButton, hideCount } = useSearchToolbar()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const ro = new ResizeObserver(([entry]) => {
      setHeight(entry.contentRect.height)
    })
    ro.observe(tree.current!)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    setScroll(0)
    setSelection(undefined)
    tree.current!.scrollTop = 0
  }, [root])
  const params = useMemo(
    () => ({ query, sensitive, scope, root, revision }),
    [query, sensitive, scope, root, revision]
  )
  const [ready, setReady] = useState<typeof params>()
  useEffect(() => {
    navigate((previous) => (previous.index === 0 ? previous : { index: 0 }))
    if (!params.query || (!params.root && params.scope === '节点')) {
      setReady(undefined)
      return
    }
    // Invalidate stale matches immediately, but wait for both the editor and
    // the query to settle before copying the document to a new worker.
    const timer = setTimeout(() => setReady(params), 180)
    return () => clearTimeout(timer)
  }, [params])
  const [results, receive] = useState<{
    params: typeof params
    error?: string
    first: number
    total: number
    page: { from: number; to: number; offset?: number }[]
  }>()
  const total = results?.params === params ? results.total : 0
  const pageIndex = total ? Math.floor(index / pageSize) : 0
  useEffect(() => {
    if (ready !== params || !params.query || !view.current || (!params.root && params.scope === '节点')) {
      receive(undefined)
      return
    }
    const worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      receive({ ...data, params })
      worker.terminate()
    }
    worker.onerror = (e) => {
      e.preventDefault()
      receive({ params, error: e.message || '搜索失败', total: 0, page: [], first: 0 })
      worker.terminate()
    }
    worker.postMessage({
      query: params.query,
      sensitive: params.sensitive,
      scope: params.scope,
      hasTree: !!params.root,
      text: view.current.state.doc.toString(),
      index: pageIndex * pageSize
    })
    return () => worker.terminate()
  }, [params, ready, pageIndex, view])
  const hit = useMemo(() => {
    if (!results || results.params !== params) return
    const item = results.page[navigation.index - results.first]
    if (item) return { ...item, node: nodeAt(params.root, item.offset) }
  }, [navigation, params, results])
  useEffect(() => {
    if (view.current) showHit(view.current, hit)
    if (root && hit?.node) {
      const parents = branch(root, hit.node).slice(0, -1)
      if (parents.some((n) => !open.has(n.from))) rebuild(new Set([...open, ...parents.map((n) => n.from)]))
      setSelection(single(hit.node))
    }
    return () => {
      if (hit?.node) setSelection((old) => (old?.nodes.values().next().value === hit.node ? undefined : old))
    }
  }, [hit, root, view])
  useEffect(() => {
    if (!lead) return
    const index = rowIndex(rows, lead)
    if (index < 0) return
    const el = tree.current!
    const y = index * rowHeight
    if (y < el.scrollTop || y + rowHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = Math.max(0, y - el.clientHeight / 2)
    const label = el.querySelector<HTMLElement>('[data-lead]')
    if (label && label.offsetWidth < el.clientWidth)
      label.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [lead, rows, navigation])
  function collapse(node: JsonNode, all: boolean, keepRoot = false) {
    const next = all && node === root ? new Set<number>() : new Set(open)
    if (all) for (const pos of next) if (pos >= node.from && pos < node.to) next.delete(pos)
    next.delete(node.from)
    if (keepRoot) next.add(node.from)
    if (selection) {
      // Keep unaffected paths first. Swing collapses siblings in document
      // order, independent of the order in which their children were picked.
      const nodes = new Set<JsonNode>()
      const promoted = new Set<JsonNode>()
      for (const n of selection.nodes) {
        if (n.from > node.from && n.to <= node.to) promoted.add(keepRoot ? branch(node, n)[1] : node)
        else nodes.add(n)
      }
      if (promoted.size) {
        let lead = selection.lead
        for (const parent of [...promoted].sort((a, b) => a.from - b.from)) {
          // A parent may itself be part of the original Shift interval.
          nodes.delete(parent)
          nodes.add(parent)
          lead = parent
        }
        setSelection({ nodes, anchor: lead, lead })
      }
    }
    rebuild(next)
  }
  function toggle(n: JsonNode) {
    if (!n.children.length) return
    if (open.has(n.from)) collapse(n, false)
    else rebuild(new Set(open).add(n.from))
  }
  function expand(node: JsonNode, yes: boolean) {
    if (yes) rebuild(new Set(open), node)
    else collapse(node, true)
  }
  function menu(node: JsonNode, level: number): Action[] {
    const copy = (title: string, disabled = false) => ({
      title,
      disabled,
      run: () => copyText(copyNode(root!, node, title))
    })
    const expandItem = (title: string, n: JsonNode, yes: boolean) => ({
      title,
      disabled: !n.children.length,
      run: () => expand(n, yes)
    })
    return [
      copy('复制Key'),
      copy('复制Value'),
      copy('复制Key+Value'),
      null,
      expandItem('展开所有子节点', node, true),
      expandItem('展开所有节点', root!, true),
      expandItem('收起所有子节点', node, false),
      expandItem('收起所有节点', root!, false),
      null,
      copy('复制 路径'),
      copy('复制 节点内容'),
      copy('复制 节点内容带格式'),
      copy('复制 同路径键值', level < 2),
      copy('复制 MAP式内容')
    ]
  }
  function move(step: number) {
    input.current?.focus()
    if (ready !== params) setReady(params)
    else if (total) navigate(({ index }) => ({ index: (index + step + total) % total }))
  }
  const start = Math.max(0, Math.min(rows.length, Math.floor(scroll / rowHeight)) - 4)
  const count = !query
    ? ''
    : scope === '节点' && !root
      ? '暂无预览'
      : results?.params === params && results.error
        ? '搜索失败'
        : results?.params !== params
          ? '…'
          : total
            ? index + 1 + '/' + total
            : '0/0'
  const hint = '输入关键字，按 Enter 查找下一个，Shift+Enter 查找上一个'
  const failure = results?.params === params ? results.error : undefined
  function selectedLabels() {
    if (!selection) return
    return rows
      .filter(({ node }) => selection.nodes.has(node))
      .map(({ node }) => caption(node))
      .join('\n')
  }
  const treePane = (
    <div
      ref={tree}
      className="node-tree"
      role="tree"
      aria-multiselectable="true"
      aria-label="JSON 节点"
      tabIndex={0}
      onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
      onCopy={(e) => {
        const text = selectedLabels()
        if (text === undefined) return
        e.preventDefault()
        e.clipboardData.setData('text/plain', clipboardText(text))
      }}
      onKeyDown={(e) => {
        if (!rows.length) return
        const mac = window.desktop.platform === 'darwin'
        if (mac ? e.metaKey : e.ctrlKey) {
          if (e.key.toLowerCase() === 'a') {
            e.preventDefault()
            const nodes = new Set(rows.map(({ node }) => node))
            setSelection({ nodes, anchor: selection?.anchor ?? rows[0].node, lead: lead ?? rows[0].node })
          } else if (e.key.toLowerCase() === 'c') {
            e.preventDefault()
            const text = selectedLabels()
            if (text !== undefined) void copyText(text)
          }
          return
        }
        if (mac && !e.shiftKey && (e.key === 'Home' || e.key === 'End')) {
          e.preventDefault()
          return
        }
        const i = rowIndex(rows, lead)
        const moveTo = (next: number) =>
          select(rows[Math.min(rows.length - 1, Math.max(0, next))].node, e.shiftKey)
        if (e.key === 'Home') moveTo(0)
        else if (e.key === 'End') moveTo(rows.length - 1)
        else if (e.key === 'ArrowDown') moveTo(i + 1)
        else if (e.key === 'ArrowUp') moveTo(i - 1)
        else if (e.key === 'ArrowRight' && lead) {
          if (!open.has(lead.from)) toggle(lead)
          else if (lead.children.length) select(lead.children[0])
        } else if (e.key === 'ArrowLeft' && lead && root) {
          if (open.has(lead.from) && lead.children.length) toggle(lead)
          else select(branch(root, lead).at(-2) ?? root)
        } else return
        e.preventDefault()
      }}
    >
      <div style={{ height: rows.length * rowHeight, paddingTop: start * rowHeight }}>
        {rows.slice(start, start + Math.ceil(height / rowHeight) + 10).map(({ node, level }) => (
          <div
            key={node.from}
            role="treeitem"
            aria-selected={selection?.nodes.has(node) ?? false}
            data-lead={node === lead || undefined}
            aria-expanded={node.children.length ? open.has(node.from) : undefined}
            aria-level={level + 1}
            style={{ paddingLeft: level * 18, height: rowHeight }}
            onClick={(e) => select(node, e.shiftKey, e.metaKey || e.ctrlKey)}
            onDoubleClick={() => toggle(node)}
            onContextMenu={(e) => {
              e.preventDefault()
              if (root) {
                select(node)
                show({ x: e.clientX, y: e.clientY, items: menu(node, level) })
              }
            }}
          >
            {level > 0 && !!node.children.length && (
              <button
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation()
                  tree.current?.focus({ preventScroll: true })
                  toggle(node)
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                {open.has(node.from) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
            )}
            {node.kind === 'array' ? (
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
                <path
                  stroke="currentColor"
                  strokeWidth="1.5"
                  fill="none"
                  d="M6 2.5H3V13.5H6 M10 2.5H13V13.5H10"
                />
              </svg>
            ) : (
              <img src={images[node.kind]} alt="" />
            )}
            {singleLine(caption(node))}
          </div>
        ))}
      </div>
    </div>
  )
  return (
    <div className="json-part preview">
      <div
        ref={bar}
        className="flat-toolbar node-search"
        data-hide-count={hideCount || undefined}
        onMouseDown={(e) => {
          if ((e.target as Element).closest('button')) e.preventDefault()
        }}
      >
        <label>
          <SearchIcon name="search" />
          <input
            type="text"
            aria-label="搜索内容"
            ref={input}
            title={failure || (hideCount && count ? '搜索结果 ' + count + '  ·  ' + hint : hint)}
            placeholder="搜索内容…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) move(e.shiftKey ? -1 : 1)
              if (e.key === 'Escape') setQuery('')
            }}
          />
          {query && (
            <button
              tabIndex={-1}
              title="清除搜索"
              onClick={() => {
                setQuery('')
                input.current?.focus()
              }}
            >
              <X size={13} />
            </button>
          )}
        </label>
        <span ref={counter} title={failure}>
          {count}
        </span>
        <i />
        <button tabIndex={-1} title="上一个 (Shift+Enter)" disabled={!total} onClick={() => move(-1)}>
          <SearchIcon name="up" />
        </button>
        <button tabIndex={-1} title="下一个 (Enter)" disabled={!total} onClick={() => move(1)}>
          <SearchIcon name="down" />
        </button>
        <button tabIndex={-1} title="区分大小写" aria-pressed={sensitive} onClick={() => setCase(!sensitive)}>
          Aa
        </button>
        <button
          tabIndex={-1}
          ref={scopeButton}
          aria-haspopup="menu"
          title={scope === '全部' ? '搜索范围' : '搜索范围 · ' + scope}
          onClick={(e) =>
            show(
              at(
                e.currentTarget,
                (['全部', '文本', '节点'] as const).map((s) => ({
                  title: s,
                  checked: s === scope,
                  run: () => {
                    setScope(s)
                    input.current?.focus()
                  }
                })),
                'right'
              )
            )
          }
        >
          <SearchIcon name="settings" />
          {scope !== '全部' && <span>{scope}</span>}
        </button>
        <i />
        <button
          tabIndex={-1}
          title="全部展开"
          disabled={!root?.children.length}
          onClick={() => expand(root!, true)}
        >
          <SearchIcon name="expand" />
          <span>全部展开</span>
        </button>
        <button
          tabIndex={-1}
          aria-label="全部收起"
          title="全部收起，保留顶层字段"
          disabled={!root?.children.length}
          onClick={() => collapse(root!, true, true)}
        >
          <SearchIcon name="collapse" />
          <span>全部收起</span>
        </button>
      </div>
      <Split
        ratio={0.65}
        initialOffset={360 - 567 * 0.65}
        min={25}
        rest={25}
        first={treePane}
        second={<NodeTable paths={selection?.nodes} viewport={height} />}
      />
    </div>
  )
}
