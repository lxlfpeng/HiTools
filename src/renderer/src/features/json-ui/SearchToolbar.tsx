import { useLayoutEffect, useRef, useState } from 'react'

// Same 20-unit drawing grid and rounded strokes as HiTools Glyph.java.
const paths = {
  search: 'M13 13L17 17',
  up: 'M5 12L10 7L15 12',
  down: 'M5 8L10 13L15 8',
  expand: 'M5 7L10 2L15 7M5 13L10 18L15 13',
  collapse: 'M5 3L10 8L15 3M5 17L10 12L15 17',
  settings: 'M10 2V4M10 16V18M2 10H4M16 10H18'
}
export function SearchIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={paths[name]} />
      {name === 'search' && <circle cx="8" cy="8" r="6" />}
      {name === 'settings' && (
        <>
          <circle cx="10" cy="10" r="6" />
          <circle cx="10" cy="10" r="2" />
          <path d={paths.settings} transform="rotate(45 10 10)" />
        </>
      )}
    </svg>
  )
}

// Like SearchBar.doLayout, measure the count even when hidden. Otherwise
// hiding it would free space and continuously toggle it back into view.
export function useSearchToolbar() {
  const bar = useRef<HTMLDivElement>(null)
  const scopeButton = useRef<HTMLButtonElement>(null)
  const counter = useRef<HTMLSpanElement>(null)
  const [hideCount, setHideCount] = useState(false)
  useLayoutEffect(() => {
    const el = bar.current!
    const count = counter.current!
    const settings = scopeButton.current!
    const controls = Array.from(el.children).slice(1) as HTMLElement[]
    function measure() {
      if (!el.clientWidth) return
      const compact = el.clientWidth < 400 + count.offsetWidth + settings.offsetWidth
      el.classList.toggle('compact-search', compact)
      const gap = parseFloat(getComputedStyle(el).columnGap)
      const occupied = controls.reduce((w, control) => w + control.offsetWidth + gap, 0)
      // 10px of padding, 6px between search and controls, 90px minimum query.
      setHideCount(el.clientWidth - 16 - occupied + gap < 90)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observer.observe(settings)
    observer.observe(count)
    measure()
    return () => observer.disconnect()
  }, [])
  return { bar, scopeButton, counter, hideCount }
}
