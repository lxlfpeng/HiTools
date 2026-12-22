import { useEffect, useRef, useState } from 'react'
import { useApp } from '../store'

export function useCommand(id: string, run: (cmd: string) => void) {
  const active = useApp((s) => s.routes[s.cursor] === id)
  const command = useRef(run)
  command.current = run
  useEffect(() => (active ? window.desktop.onCommand((cmd) => command.current(cmd)) : undefined), [active])
}
export function Tabs({
  items,
  index,
  disabled,
  select
}: {
  items: string[]
  index: number
  disabled?: number
  select: (i: number) => void
}) {
  return (
    <div className="flat-tabs" role="tablist">
      {items.map((name, i) => (
        <button
          key={name}
          role="tab"
          disabled={i === disabled}
          aria-selected={i === index}
          onClick={() => select(i)}
        >
          {name}
        </button>
      ))}
    </div>
  )
}
export function Copy({
  value,
  label = '复制',
  icon,
  className
}: {
  value: string
  label?: string
  icon?: React.ReactNode
  className?: string
}) {
  const [status, set] = useState('')
  return (
    <button
      className={className}
      disabled={!value}
      onClick={async () => {
        try {
          await window.desktop.copyText(value)
          set('已复制')
        } catch {
          set('复制失败')
        }
        setTimeout(() => set(''), 1200)
      }}
    >
      {icon}
      {status || label}
    </button>
  )
}
export async function paste(area: HTMLTextAreaElement, change: (s: string) => void) {
  const text = await window.desktop.pasteText()
  if (text) {
    area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end')
    change(area.value)
  }
  area.focus()
}
