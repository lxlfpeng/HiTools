import type { Box, Hierarchy, Widget } from './layoutTree'

export function lengthValue(px: number, dpi?: number) {
  return dpi ? Math.round((px * 1600) / dpi) / 10 : px
}

function nearest(a: number, aw: number, b: number, bw: number) {
  if (a + aw < b) return [a + aw, b]
  if (b + bw < a) return [a, b + bw]
  const overlap = (Math.max(a, b) + Math.min(a + aw, b + bw)) / 2
  return [overlap, overlap]
}

type Segment = [number, number, number, number]

function contains(a: Box, b: Box) {
  return a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height
}

export function spacing(a: Box, b: Box): { distances: Record<string, number>; lines: Segment[] } {
  // For nested rectangles the nearest edge gap is always zero. Measure all four insets.
  if (contains(a, b) || contains(b, a)) {
    const [outer, inner] = contains(a, b) ? [a, b] : [b, a]
    const { x, y, width, height } = inner
    const cx = x + width / 2,
      cy = y + height / 2,
      right = outer.x + outer.width,
      bottom = outer.y + outer.height
    return {
      distances: { 左: x - outer.x, 上: y - outer.y, 右: right - x - width, 下: bottom - y - height },
      lines: [
        [outer.x, cy, x, cy],
        [cx, outer.y, cx, y],
        [x + width, cy, right, cy],
        [cx, y + height, cx, bottom]
      ]
    }
  }
  const [x1, x2] = nearest(a.x, a.width, b.x, b.width)
  const [y1, y2] = nearest(a.y, a.height, b.y, b.height)
  return {
    distances: { 水平: Math.abs(x1 - x2), 垂直: Math.abs(y1 - y2) },
    lines: [
      [x1, y1, x2, y1],
      [x2, y1, x2, y2]
    ]
  }
}

export function markSpacing(ctx: CanvasRenderingContext2D, a: Box, b?: Box) {
  ctx.save()
  ctx.strokeStyle = '#ff8c12'
  ctx.lineWidth *= 1.6
  ctx.strokeRect(a.x, a.y, a.width, a.height)
  if (b) {
    ctx.strokeStyle = '#ff3873'
    ctx.fillStyle = ctx.strokeStyle
    for (const [x1, y1, x2, y2] of spacing(a, b).lines) {
      if (x1 === x2 && y1 === y2) continue
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
      ctx.stroke()
      for (const [x, y] of [
        [x1, y1],
        [x2, y2]
      ]) {
        ctx.beginPath()
        ctx.arc(x, y, ctx.lineWidth * 1.4, 0, 2 * Math.PI)
        ctx.fill()
      }
    }
  }
  ctx.restore()
}

// Attribute literals stay data in both the Java selector and its Python string wrapper.
export function locatorCode(item: Widget, tree: Hierarchy) {
  const attrs = [
    ['resource-id', 'resourceId'],
    ['content-desc', 'description'],
    ['text', 'text'],
    ['class', 'className'],
    ['package', 'packageName']
  ]
  const filters: string[] = []
  const args: string[] = []
  let candidates = tree.nodes
  for (const [attr, method] of attrs) {
    const value = item.element.getAttribute(attr)
    if (!value) continue
    const next = candidates.filter((n) => n.element.getAttribute(attr) === value)
    if (next.length === candidates.length && filters.length) continue
    const literal = JSON.stringify(value)
    filters.push('.' + method + '(' + literal + ')')
    args.push(method + '=' + literal)
    candidates = next
    if (next.length === 1) break
  }
  const ordinal = candidates.length > 1 || !filters.length
  if (ordinal) {
    const index = candidates.indexOf(item)
    filters.push('.instance(' + index + ')')
    args.push('instance=' + index)
  }
  const selector = 'new UiSelector()' + filters.join('')
  const appium = item.unique
    ? 'AppiumBy.ID, ' + JSON.stringify(item.id)
    : 'AppiumBy.ANDROID_UIAUTOMATOR, ' + JSON.stringify(selector)
  return {
    ordinal,
    selector,
    appium:
      'from appium.webdriver.common.appiumby import AppiumBy\n\nelement = driver.find_element(' +
      appium +
      ')',
    java:
      'import androidx.test.uiautomator.UiObject;\nimport androidx.test.uiautomator.UiSelector;\n\nUiObject element = device.findObject(' +
      selector +
      ');',
    u2: 'element = d(' + args.join(', ') + ')'
  }
}
