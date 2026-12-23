import type { Action, Popup } from '../../components/widgets'
import { attributesText, center, type Widget } from './layoutTree'

export function widgetMenu(
  point: { x: number; y: number },
  item: Widget,
  layers: Widget[],
  image: HTMLImageElement,
  choose: (item: Widget) => void,
  show: (p: Popup) => void,
  copy: (value: string) => void,
  exportPng: (action: 'savePng' | 'copyPng', data: string) => void,
  code: () => void,
  expand: (open: boolean) => void
): Popup {
  const el = item.element
  const box = item.box
  const { crop, available } = componentCrop(item, image, exportPng)
  const entry = (title: string, value?: string | null): Action => ({
    title,
    disabled: !value,
    run: () => value && copy(value)
  })
  const items: Action[] = [
    {
      title: '选择重叠组件',
      disabled: layers.length < 2,
      run: () =>
        show({
          ...point,
          items: layers.map((n, i) => ({
            title:
              i +
              1 +
              '. ' +
              n.name +
              (n.id ? ' #' + n.id.split('/').pop() : '') +
              '   ' +
              n.box!.width +
              ' × ' +
              n.box!.height,
            checked: item === n,
            tip: n.path,
            run: () => choose(n)
          }))
        })
    },
    { title: '定位父组件', disabled: !item.parent, run: () => item.parent && choose(item.parent) },
    { title: '展开全部子节点', disabled: !item.children.length, run: () => expand(true) },
    { title: '折叠全部子节点', disabled: !item.children.length, run: () => expand(false) },
    null,
    entry('复制文本', el.getAttribute('text')),
    entry('复制资源 ID', item.id),
    entry('复制组件类名', el.getAttribute('class')),
    entry('复制内容描述', el.getAttribute('content-desc')),
    entry('复制包名', el.getAttribute('package')),
    entry('复制 XPath', item.path),
    entry('复制全部属性', attributesText(item)),
    { title: '生成定位代码', run: code },
    null,
    entry('复制中心坐标', box && center(box).join(',')),
    entry('复制组件范围', el.getAttribute('bounds')),
    entry('复制 ADB 点击命令', box && 'adb shell input tap ' + center(box).join(' ')),
    null,
    { title: '复制组件截图', disabled: !available, run: () => crop('copyPng') },
    { title: '保存组件截图', disabled: !available, run: () => crop('savePng') }
  ]
  return { ...point, items }
}

export function componentCrop(
  item: Widget,
  image: HTMLImageElement,
  exportPng: (action: 'savePng' | 'copyPng', data: string) => void
) {
  const box = item.box
  const left = Math.max(0, box?.x ?? 0),
    top = Math.max(0, box?.y ?? 0)
  const width = box ? Math.min(image.naturalWidth, box.x + box.width) - left : 0
  const height = box ? Math.min(image.naturalHeight, box.y + box.height) - top : 0
  const available = width > 0 && height > 0
  function crop(action: 'savePng' | 'copyPng') {
    if (!available) return
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d')!.drawImage(image, -left, -top)
    exportPng(action, canvas.toDataURL())
  }
  return { available, crop }
}
