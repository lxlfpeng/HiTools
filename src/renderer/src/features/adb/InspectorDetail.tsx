import { useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Check, Copy, X, ChevronRight, Languages, CopyCheck, Download, Images, CodeXml } from 'lucide-react'
import type { NativeTextStyle } from '../../../../shared/adb'
import { bridge, Target } from './common'
import { estimateText, matchesText, textRoute } from './textStyle'
import { center, type Hierarchy, type Widget } from './layoutTree'

import { lengthValue } from './layoutDebug'
import { componentCrop } from './inspectorMenu'

export function CopyValue({
  value,
  children,
  label
}: {
  value: string
  children?: ReactNode
  label?: string
}) {
  const [copied, set] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => set(false), 1000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <button
      className="inspect-copy"
      data-copied={copied || undefined}
      aria-label={label}
      title={value}
      onClick={async () => {
        await window.desktop.copyText(value)
        set(true)
      }}
    >
      <span>{children ?? value}</span>
      {copied ? <CopyCheck size={13} /> : <Copy size={13} />}
    </button>
  )
}

type StyleProps = {
  item: Widget
  image: HTMLImageElement
  english: boolean
}

// Cache only for the lifetime of this screenshot. A refreshed tree can reuse Widget objects.
const styleReads = new WeakMap<HTMLImageElement, Map<Widget, Promise<NativeTextStyle | null>>>()
function TextStyle({ item, image, english }: StyleProps) {
  const { serial, active } = useContext(Target)
  const sample = useMemo(
    () => estimateText(image, item.box!, item.element.getAttribute('text')!),
    [image, item]
  )
  const [result, setResult] = useState<{ sample: typeof sample; style: NativeTextStyle | null }>()
  const route = textRoute(item)
  useEffect(() => {
    if (!active || !route) return
    let cancelled = false
    const cache = styleReads.get(image) ?? new Map<Widget, Promise<NativeTextStyle | null>>()
    styleReads.set(image, cache)
    function read() {
      let request = cache.get(item)
      if (!request) {
        request = bridge.run(serial, 'textStyle', route).catch(() => null)
        cache.set(item, request)
      }
      request.then((style) => {
        if (!cancelled) setResult({ sample, style: style && matchesText(item, style) ? style : null })
      })
    }
    // Avoid a new ADB request for every row when navigating with the arrow keys.
    const timer = window.setTimeout(read, cache.has(item) ? 0 : 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [serial, active, route, image, item, sample])
  const pending = active && route && result?.sample !== sample
  const native = result?.sample === sample ? result.style : null
  const px = native?.px ?? sample.px
  const round = (n: number) => Math.round(n * 100) / 100
  const size = px
    ? (native?.sp && native.px ? round(native.sp) + ' sp / ' : '') + round(px) + ' px'
    : undefined
  const rows = [
    ['textSize', '文字大小', size, !!native?.px],
    ['textColor', '文字颜色', native?.textColor ?? sample.textColor, !!native?.textColor],
    [
      'backgroundColor',
      '背景颜色',
      native?.backgroundColor ?? sample.backgroundColor,
      !!native?.backgroundColor
    ]
  ] as const
  return (
    <div className="inspect-style">
      {rows.map(([key, label, value, system]) => (
        <div className="inspect-field" key={key}>
          <span title={key}>{english ? key : label}</span>
          <div className="style-value">
            {value ? (
              <CopyValue value={value} label={'复制' + label}>
                {key !== 'textSize' && (
                  <i
                    style={{
                      backgroundColor: value.length === 9 ? '#' + value.slice(3) + value.slice(1, 3) : value
                    }}
                  />
                )}
                {value}
              </CopyValue>
            ) : (
              <span>{pending ? '读取中…' : '无法识别'}</span>
            )}
            {value && (
              <small
                title={
                  system
                    ? key === 'textSize'
                      ? 'Android 系统返回，sp 按设备字体设置换算'
                      : 'Android 系统返回的颜色'
                    : '根据原始截图估算，可能与应用设置不同'
                }
              >
                {system ? '系统' : '估算'}
              </small>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

const labels: Record<string, string> = {
  'resource-id': '资源 ID',
  text: '组件文本',
  'content-desc': '内容描述',
  package: '所属包名',
  index: '节点索引',
  bounds: '组件范围',
  start: '起点坐标',
  end: '终点坐标',
  center: '中心坐标',
  clickable: '可点击',
  'long-clickable': '可长按',
  enabled: '已启用',
  scrollable: '可滚动',
  checkable: '可勾选',
  checked: '已勾选',
  focusable: '可获取焦点',
  focused: '已获取焦点',
  selected: '已选中',
  password: '密码框',
  'visible-to-user': '用户可见',
  editable: '可编辑',
  'accessibility-focused': '无障碍焦点',
  hint: '输入提示',
  'drawing-order': '绘制顺序',
  NAF: '缺少无障碍描述'
}
const basic = ['resource-id', 'text', 'content-desc', 'package', 'index']
const states = [
  'clickable',
  'long-clickable',
  'enabled',
  'scrollable',
  'checkable',
  'checked',
  'focusable',
  'focused',
  'selected',
  'password',
  'visible-to-user',
  'editable',
  'accessibility-focused'
]
type Field = [string, string]
function fields(item: Widget, selector: string, dpi?: number): [string, Field[]][] {
  const el = item.element
  const read = (names: string[]): Field[] =>
    names.filter((name) => el.getAttribute(name)).map((name) => [name, el.getAttribute(name)!])
  const other = read(
    el
      .getAttributeNames()
      .filter(
        (name) => !basic.includes(name) && !states.includes(name) && !['class', 'bounds'].includes(name)
      )
  )
  const position = read(['bounds'])
  const b = item.box
  const point = (x: number, y: number) =>
    lengthValue(x, dpi) + ', ' + lengthValue(y, dpi) + (dpi ? ' dp' : '')
  if (b)
    position.push(
      ['start', point(b.x, b.y)],
      ['end', point(b.x + b.width, b.y + b.height)],
      ['center', point(...center(b))]
    )
  const locator: Field[] = [['XPath', item.path]]
  locator.push(['UiSelector', selector])
  return [
    ['基本信息', read(basic)],
    ['文字样式', []],
    ['位置与尺寸', position],
    ['交互状态', read(states)],
    ['定位信息', locator],
    ['其他属性', other]
  ]
}

type Props = {
  dpi?: number
  selector?: string
  showCode: () => void
  exportPng: (action: 'savePng' | 'copyPng', data: string) => void
  selected?: Widget
  hierarchy?: Hierarchy
  image: HTMLImageElement
  english: boolean
  toggleLanguage: () => void
  clear: () => void
  copyAll: () => void
  elapsed?: number
  captured?: number
}
export function InspectorDetail({
  selected,
  dpi,
  selector,
  showCode,
  exportPng,
  hierarchy,
  image,
  english,
  toggleLanguage,
  clear,
  copyAll,
  elapsed,
  captured
}: Props) {
  const [folded, fold] = useState<string[]>([])
  if (!hierarchy) return null
  if (!selected) {
    const { nodes } = hierarchy
    const info = [
      ['应用包名', nodes[0]?.element.getAttribute('package') || '—'],
      ['屏幕尺寸', image.naturalWidth + '×' + image.naturalHeight + ' px'],
      ['屏幕方向', image.naturalWidth > image.naturalHeight ? '横屏' : '竖屏'],
      ['组件总数', nodes.length],
      ['最大层级', nodes.reduce((d, n) => Math.max(d, n.depth), 0)],
      ['可点击组件', nodes.filter((n) => n.element.getAttribute('clickable') === 'true').length],
      ['有文本组件', nodes.filter((n) => n.element.getAttribute('text')).length],
      ['抓取耗时', elapsed + ' ms'],
      ['更新时间', captured && new Date(captured).toLocaleTimeString('zh-CN', { hour12: false })]
    ]
    return (
      <div className="inspect-summary">
        <h3>当前页面</h3>
        {info.map(([k, v]) => (
          <div key={k}>
            <span>{k}</span>
            <strong>{v}</strong>
          </div>
        ))}
        <p>点击截图或组件树查看属性，右键可选择重叠组件。</p>
      </div>
    )
  }
  const box = selected.box
  const { available, crop } = componentCrop(selected, image, exportPng)
  return (
    <div className="inspect-detail">
      <div className="inspect-detail-head">
        <div className="inspect-class">
          <CopyValue value={selected.type} />
        </div>
        <button title={english ? '显示中文属性名' : '显示英文属性名'} onClick={toggleLanguage}>
          <Languages size={15} />
        </button>
        <button title="返回页面概览" onClick={clear}>
          <X size={15} />
        </button>
      </div>
      <div className="inspect-sections">
        {fields(selected, selector ?? '', dpi).map(([name, rows]) => {
          const style = name === '文字样式'
          if (
            style
              ? !box ||
                !selected.element.getAttribute('text')?.trim() ||
                selected.element.getAttribute('password') === 'true'
              : !rows.length
          )
            return null
          const open = !folded.includes(name)
          return (
            <section key={name}>
              <button
                className="inspect-group"
                aria-expanded={open}
                onClick={() => fold(open ? [...folded, name] : folded.filter((n) => n !== name))}
              >
                <ChevronRight size={13} />
                {name}
              </button>
              {open && (
                <>
                  {style && <TextStyle image={image} item={selected} english={english} />}
                  {name === '位置与尺寸' && box && (
                    <div className="inspect-box">
                      <span>{lengthValue(box.y, dpi)}</span>
                      <span>{lengthValue(box.x, dpi)}</span>
                      <strong>
                        {lengthValue(box.width, dpi)} × {lengthValue(box.height, dpi)}
                        {dpi ? ' dp' : ''}
                      </strong>
                      <span>{lengthValue(box.x + box.width, dpi)}</span>
                      <span>{lengthValue(box.y + box.height, dpi)}</span>
                    </div>
                  )}
                  {rows.map(([key, value]) => (
                    <div className="inspect-field" key={key}>
                      <span title={key}>{english ? key : (labels[key] ?? key)}</span>
                      <CopyValue value={value} label={'复制' + (labels[key] ?? key)}>
                        {states.includes(key) && (value === 'true' || value === 'false') ? (
                          value === 'true' ? (
                            <Check size={15} aria-label="是" color="var(--success)" />
                          ) : (
                            <X size={15} aria-label="否" color="var(--error)" />
                          )
                        ) : (
                          value
                        )}
                      </CopyValue>
                    </div>
                  ))}
                </>
              )}
            </section>
          )
        })}
      </div>
      <div className="inspect-actions">
        <button disabled={!available} title="复制组件截图" onClick={() => crop('copyPng')}>
          <Images size={15} />
        </button>
        <button disabled={!available} title="保存组件截图" onClick={() => crop('savePng')}>
          <Download size={15} />
        </button>
        <button title="生成定位代码" aria-label="生成定位代码" onClick={showCode}>
          <CodeXml size={15} />
          定位代码
        </button>
        <button className="inspect-copy-all" title="复制全部属性" onClick={copyAll}>
          <Copy size={13} />
          复制全部属性
        </button>
      </div>
    </div>
  )
}
