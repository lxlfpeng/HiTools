export type Box = { x: number; y: number; width: number; height: number }
export interface Widget {
  element: Element
  parent?: Widget
  children: Widget[]
  depth: number
  type: string
  name: string
  id: string
  unique: boolean
  key: string
  path: string
  box?: Box
  search: string
}
export type Hierarchy = {
  xml: string
  root: Element
  boxes: Map<Element, Box>
  nodes: Widget[]
}

export function parseHierarchy(xml: string): Hierarchy {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  const root = doc.documentElement
  if (root.tagName !== 'hierarchy' || doc.querySelector('parsererror')) throw Error('无法解析设备布局')
  const elements = Array.from(root.querySelectorAll('node'))
  const counts = new Map<string, number>()
  for (const el of elements) {
    const id = el.getAttribute('resource-id')
    if (id) counts.set(id, (counts.get(id) || 0) + 1)
  }
  const boxes = new Map<Element, Box>()
  let rootCount = 0
  const byElement = new Map<Element, Widget>()
  // Keep original Android elements intact. Both tree views use the same ordered nodes.
  for (const el of elements) {
    const parent = byElement.get(el.parentElement!)
    const id = el.getAttribute('resource-id') || ''
    const type = el.getAttribute('class') || 'node'
    const unique = counts.get(id) === 1
    const bounds = el.getAttribute('bounds')?.match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/)
    if (bounds) {
      const [, x, y, r, b] = bounds.map(Number)
      boxes.set(el, { x, y, width: r - x, height: b - y })
    }
    const index = parent ? parent.children.length + 1 : ++rootCount
    const path =
      unique && !id.includes('"')
        ? '//*[@resource-id="' + id + '"]'
        : (parent?.path ?? '/hierarchy') + '/node[' + index + ']'
    const item: Widget = {
      element: el,
      parent,
      children: [],
      depth: parent ? parent.depth + 1 : 1,
      type,
      name: type.split('.').pop() || type,
      id,
      unique,
      path,
      key: JSON.stringify([el.getAttribute('package'), type, path]),
      box: boxes.get(el),
      search: Array.from(el.attributes, (a) => a.name + ' ' + a.value)
        .join(' ')
        .toLowerCase()
    }
    parent?.children.push(item)
    byElement.set(el, item)
  }
  return { xml, root, boxes, nodes: Array.from(byElement.values()) }
}

export function ancestors(item?: Widget) {
  const result: Widget[] = []
  while (item) {
    result.push(item)
    item = item.parent
  }
  return result.reverse()
}

export function restoreWidget(previous: Widget, hierarchy: Hierarchy, unchanged: boolean) {
  // Even identical siblings have distinct positional paths within the same XML.
  if (unchanged) return hierarchy.nodes.find((n) => n.path === previous.path)
  const el = previous.element
  const candidates = hierarchy.nodes.filter(
    (n) =>
      n.type === previous.type &&
      n.id === previous.id &&
      n.element.getAttribute('package') === el.getAttribute('package')
  )
  if (previous.unique) return candidates.length === 1 && candidates[0].unique ? candidates[0] : undefined
  const matches = candidates.filter(
    (n) =>
      ['text', 'content-desc'].every((a) => el.getAttribute(a) === n.element.getAttribute(a)) &&
      n.parent?.type === previous.parent?.type &&
      n.parent?.id === previous.parent?.id
  )
  if (matches.length !== 1) return
  const match = matches[0]
  // Anonymous containers without a label need a matching structural position as well.
  if (
    !previous.id &&
    !el.getAttribute('text') &&
    !el.getAttribute('content-desc') &&
    (match.path !== previous.path || el.getAttribute('bounds') !== match.element.getAttribute('bounds'))
  )
    return
  return match
}

const aliases = new Map([
  ['id', 'resource-id'],
  ['desc', 'content-desc']
])
export function searchWidgets(nodes: Widget[], query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const field = /^([a-z][\w-]*):\s*(.+)$/.exec(q)
  if (field) {
    const attr = aliases.get(field[1]) ?? field[1]
    // Unknown prefixes can be part of a literal resource ID, e.g. dev:id/title.
    if (
      nodes.some((n) => n.element.hasAttribute(attr)) ||
      [
        'text',
        'class',
        'content-desc',
        'resource-id',
        'package',
        'clickable',
        'enabled',
        'scrollable'
      ].includes(attr)
    )
      return nodes.filter((n) => n.element.getAttribute(attr)?.toLowerCase().includes(field[2]))
  }
  return nodes.filter((n) => n.search.includes(q))
}

export function layersAt(nodes: Widget[], x: number, y: number) {
  return nodes
    .filter(({ box: b }) => b && b.x <= x && x < b.x + b.width && b.y <= y && y < b.y + b.height)
    .reverse()
    .sort((a, b) => a.box!.width * a.box!.height - b.box!.width * b.box!.height)
}

export function center(box: Box): [number, number] {
  return [Math.floor(box.x + box.width / 2), Math.floor(box.y + box.height / 2)]
}

export function attributesText(node: Widget) {
  return Array.from(node.element.attributes, (a) => a.name + '=' + a.value).join('\n')
}
