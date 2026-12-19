import { useLayoutEffect, useRef } from 'react'
import { ChevronDown, ChevronRight, History, LayoutDashboard, Star } from 'lucide-react'
import { filterTools, groups, tools } from '../catalog'
import { useApp } from '../store'

export const pages = [
  { id: 'home', title: '工具总览', icon: LayoutDashboard },
  { id: 'favorites', title: '我的收藏', icon: Star },
  { id: 'recent', title: '最近使用', icon: History }
]

export function ToolNavigation({ route }: { route: string }) {
  const { prefs, update, go, query } = useApp()
  const { compact, folded, favorites } = prefs
  const search = route === 'home' && !compact ? query.trim() : ''
  const visible = search ? filterTools(tools, search) : tools
  const list = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const active = list.current?.querySelector('[aria-current="page"]')
    if (active) active.scrollIntoView({ block: 'nearest' })
    else list.current?.scrollTo(0, 0)
  }, [route, compact, search])

  function toggleGroup(id: string) {
    update({ folded: folded.includes(id) ? folded.filter((group) => group !== id) : [...folded, id] })
  }

  return (
    <nav aria-label="工具导航">
      <div className="shortcuts">
        {pages.map((page) => (
          <button
            key={page.id}
            className="nav"
            title={page.title}
            aria-label={page.title}
            aria-current={route === page.id ? 'page' : undefined}
            onClick={() => go(page.id)}
          >
            <page.icon />
            <span>{page.title}</span>
            {page.id === 'favorites' && favorites.length > 0 && <small>{favorites.length}</small>}
          </button>
        ))}
      </div>
      <div className="tool-list" ref={list}>
        {groups.map((group) => {
          const items = visible.filter((tool) => tool.group === group.id)
          if (!items.length) return null
          const open = compact || !!search || !folded.includes(group.id)
          const Chevron = open ? ChevronDown : ChevronRight
          return (
            <div key={group.id} className="tool-group">
              {!compact &&
                (search ? (
                  <div className="group-title">{group.title}</div>
                ) : (
                  <button
                    className="group-title"
                    aria-expanded={open}
                    aria-controls={'tools-' + group.id}
                    onClick={() => toggleGroup(group.id)}
                  >
                    <Chevron size={16} />
                    {group.title}
                  </button>
                ))}
              <div id={'tools-' + group.id} hidden={!open}>
                {items.map((tool) => {
                  const Icon = tool.sidebarIcon ?? tool.icon
                  return (
                    <button
                      className="nav tool-item"
                      key={tool.id}
                      aria-label={tool.title}
                      title={tool.title + (tool.view || tool.planned ? '' : '（待迁移）')}
                      aria-current={route === tool.id ? 'page' : undefined}
                      onClick={() => go(tool.id)}
                    >
                      <Icon />
                      <span>{tool.title}</span>
                      {!tool.view && !tool.planned && <small>待迁移</small>}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
        {!visible.length && <p className="no-tools">未找到工具</p>}
      </div>
    </nav>
  )
}
