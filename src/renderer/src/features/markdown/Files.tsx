import { useState, useEffect } from 'react'
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen, RefreshCw } from 'lucide-react'
import type { MarkdownEntry } from '../../../../shared/markdown'
type Props = { root: MarkdownEntry; active?: string; open: (id: string) => void; version: number }
function Branch({ root, open, active, version }: Props) {
  const [children, set] = useState<MarkdownEntry[]>()
  const [error, fail] = useState(false)
  const [expanded, toggle] = useState(new Set<string>())
  useEffect(() => () => window.desktop.markdown.collapse(root.id), [root.id])
  useEffect(() => {
    let live = true
    fail(false)
    window.desktop.markdown
      .list(root.id)
      .then((items) => {
        if (!live) return
        set(items)
        const folders = new Set(items.filter((item) => item.folder).map((item) => item.id))
        toggle((old) => new Set([...old].filter((id) => folders.has(id))))
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [root.id, version])
  if (error) return <small>无法读取目录</small>
  if (!children?.length) return <small>{children ? '没有 Markdown 文件' : '正在读取…'}</small>
  return children.map((item) => {
    const shown = expanded.has(item.id)
    const Arrow = shown ? ChevronDown : ChevronRight
    return (
      <div key={item.id}>
        <button
          aria-expanded={item.folder ? shown : undefined}
          aria-current={item.id === active ? 'page' : undefined}
          title={item.name}
          onClick={() => {
            if (!item.folder) return open(item.id)
            const next = new Set(expanded)
            if (shown) next.delete(item.id)
            else next.add(item.id)
            toggle(next)
          }}
        >
          {item.folder ? (
            <>
              <Arrow size={13} />
              <Folder size={15} />
            </>
          ) : (
            <FileText size={15} />
          )}
          <span>{item.name}</span>
        </button>
        {shown && (
          <div className="md-nested">
            <Branch root={item} active={active} open={open} version={version} />
          </div>
        )}
      </div>
    )
  })
}
export function Files(props: Props & { refresh: () => void }) {
  return (
    <section className="md-tree" aria-label="文件目录">
      <div className="md-root">
        <FolderOpen size={16} />
        <strong title={props.root.name}>{props.root.name}</strong>
        <button title="刷新目录" onClick={props.refresh}>
          <RefreshCw size={14} />
        </button>
      </div>
      <div className="md-entries">
        <Branch key={props.root.id} {...props} />
      </div>
    </section>
  )
}
