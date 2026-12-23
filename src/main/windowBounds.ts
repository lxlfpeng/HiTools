import type { Rectangle, Size } from 'electron'

type WindowBounds = Size & { x?: number; y?: number }

export function fitWindowBounds(
  saved: WindowBounds,
  primary: Rectangle,
  workAreas: Rectangle[]
): WindowBounds {
  const { x, y } = saved
  let target: Rectangle | undefined
  let largestOverlap = 0
  if (x !== undefined && y !== undefined && Number.isSafeInteger(x) && Number.isSafeInteger(y)) {
    for (const area of workAreas) {
      const w = Math.min(x + saved.width, area.x + area.width) - Math.max(x, area.x)
      const h = Math.min(y + saved.height, area.y + area.height) - Math.max(y, area.y)
      if (w > 0 && h > 0 && w * h > largestOverlap) {
        largestOverlap = w * h
        target = area
      }
    }
  }

  const area = target ?? primary
  const width = Math.min(saved.width, area.width)
  const height = Math.min(saved.height, area.height)
  if (!target || x === undefined || y === undefined) return { width, height }
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height))
  }
}
