import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Ellipsis } from 'lucide-react'

export type Action = {
  title: string
  icon?: ReactNode
  run: () => void
  disabled?: boolean
  checked?: boolean
  tip?: string
} | null
export interface Popup {
  x: number
  y: number
  items: Action[]
  align?: 'left' | 'right'
}
export function Menu({ popup, close }: { popup: Popup; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = ref.current!
    const x = popup.align === 'right' ? popup.x - menu.offsetWidth : popup.x
    menu.style.left = Math.max(0, Math.min(x, innerWidth - menu.offsetWidth)) + 'px'
    menu.style.top = Math.max(0, Math.min(popup.y, innerHeight - menu.offsetHeight)) + 'px'
    const previous = document.activeElement
    menu.focus()
    return () => {
      if (previous instanceof HTMLElement && menu.contains(document.activeElement))
        previous.focus({ preventScroll: true })
    }
  }, [popup])
  return (
    <div
      className="flat-overlay"
      onPointerDown={close}
      onContextMenu={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div
        role="menu"
        ref={ref}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Tab') {
            e.preventDefault()
            close()
            return
          }
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
          e.preventDefault()
          const choices = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
          const current = choices.findIndex((item) => item === document.activeElement)
          const last = choices.length - 1
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? last
                : e.key === 'ArrowDown'
                  ? (current + 1) % choices.length
                  : current <= 0
                    ? last
                    : current - 1
          choices[next]?.focus()
        }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {popup.items.map((item, i) =>
          item ? (
            <button
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              title={item.tip}
              key={i}
              disabled={item.disabled}
              onClick={() => {
                close()
                item.run()
              }}
            >
              {item.icon}
              {item.title}
            </button>
          ) : (
            <hr key={i} />
          )
        )}
      </div>
    </div>
  )
}
export function at(element: HTMLElement, items: Action[], align: Popup['align'] = 'left') {
  const { left, right, bottom } = element.getBoundingClientRect()
  return { x: align === 'right' ? right : left, y: bottom, items, align }
}
export function Toolbar({ items, show }: { items: NonNullable<Action>[]; show: (p: Popup) => void }) {
  const bar = useRef<HTMLDivElement>(null)
  const [n, setN] = useState(items.length)
  useLayoutEffect(() => {
    const element = bar.current!
    const resize = new ResizeObserver(() => {
      const controls = Array.from(element.children) as HTMLElement[]
      const available = element.clientWidth - 10
      let size = controls.slice(0, -1).reduce((a, b) => a + b.offsetWidth + 5, -5)
      let i = controls.length - 1
      if (size > available) {
        size += controls[i].offsetWidth + 5
        while (i > 0 && size > available) size -= controls[--i].offsetWidth + 5
      }
      setN(i)
    })
    resize.observe(element)
    return () => resize.disconnect()
  }, [])
  return (
    <div className="flat-toolbar" ref={bar}>
      {items.map((item, i) => (
        <button key={item.title} className={i >= n ? 'measure' : ''} title={item.tip} onClick={item.run}>
          {item.title}
        </button>
      ))}
      <button
        className={n === items.length ? 'measure' : ''}
        title="更多编辑操作"
        onClick={(e) => show(at(e.currentTarget, items.slice(n)))}
      >
        <Ellipsis size={16} />
      </button>
    </div>
  )
}
export function Split({
  vertical = false,
  first,
  second,
  ratio,
  initialOffset,
  min = 90,
  rest = 90
}: {
  vertical?: boolean
  first: ReactNode
  second: ReactNode
  ratio: number
  initialOffset?: number
  min?: number
  rest?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  // Swing distributes a resize by weight while keeping the user's divider offset.
  const [position, setPosition] = useState(initialOffset ?? ratio)
  useLayoutEffect(() => setPosition(initialOffset ?? ratio), [initialOffset, ratio, vertical])
  const preferred =
    initialOffset === undefined
      ? position * 100 + '%'
      : 'round(down, calc(' + ratio * 100 + '% + ' + position + 'px), 1px)'
  const tracks = 'clamp(' + min + 'px, ' + preferred + ', 100% - ' + (5 + rest) + 'px) 5px minmax(0,1fr)'
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const b = ref.current!.getBoundingClientRect()
    const size = vertical ? b.height : b.width
    const position = Math.min(
      size - 5 - rest,
      Math.max(min, vertical ? e.clientY - b.top : e.clientX - b.left)
    )
    setPosition(initialOffset === undefined ? position / size : position - size * ratio)
  }
  return (
    <div
      ref={ref}
      className="flat-split"
      style={vertical ? { gridTemplateRows: tracks } : { gridTemplateColumns: tracks }}
    >
      {first}
      <div
        role="separator"
        aria-orientation={vertical ? 'horizontal' : 'vertical'}
        className="divider-grip"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={move}
      />
      {second}
    </div>
  )
}
