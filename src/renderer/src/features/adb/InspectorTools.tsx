import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftRight, Crosshair, Pipette, Ruler, ScanSearch, X } from 'lucide-react'
import { FlatDialog } from '../../components/FlatDialog'
import type { Widget } from './layoutTree'
import { lengthValue, spacing, type locatorCode } from './layoutDebug'

export type Tool = 'color' | 'zoom' | 'measure'
type Pixel = { x: number; y: number; hex: string; rgb: string; left: number; top: number; transform: string }
type Props = {
  canvas: HTMLCanvasElement
  image: HTMLImageElement
  active: boolean
  tool?: Tool
  change: (mode?: Tool) => void
  anchor?: Widget
  current?: Widget
  dpi?: number
  dp: boolean
  setDp: (value: boolean) => void
  copy: (text: string) => void
  autoRefresh: () => void
  paused: boolean
  reading: boolean
}

function Automatic({
  active,
  paused,
  reading,
  refresh
}: {
  active: boolean
  paused: boolean
  reading: boolean
  refresh: () => void
}) {
  const [seconds, set] = useState(0)
  const tick = useEffectEvent(refresh)
  useEffect(() => {
    if (!active || !seconds || paused || reading) return
    let timer: number
    function schedule() {
      clearTimeout(timer)
      if (!document.hidden)
        timer = window.setTimeout(() => {
          if (document.hidden) return
          if (
            document.querySelector(
              'dialog[open],.flat-overlay,.inspect-search:focus-within,.luna-split-pane-overlay,.capture-view:active'
            )
          )
            schedule()
          else tick()
        }, seconds * 1000)
    }
    schedule()
    const events = ['visibilitychange', 'pointerdown', 'pointerup', 'keydown', 'wheel']
    for (const event of events) document.addEventListener(event, schedule, true)
    return () => {
      clearTimeout(timer)
      for (const event of events) document.removeEventListener(event, schedule, true)
    }
  }, [seconds, active, paused, reading])
  return (
    <label title="每次读取完成后再计时，切换页面或使用调试工具时暂停">
      {seconds && reading ? '刷新中' : seconds && paused ? '已暂停' : '自动刷新'}
      <select aria-label="自动刷新间隔" value={seconds} onChange={(e) => set(Number(e.target.value))}>
        <option value={0}>关闭</option>
        {[2, 3, 5, 10].map((n) => (
          <option key={n} value={n}>
            {n} 秒
          </option>
        ))}
      </select>
    </label>
  )
}

// offsetX/Y are local to the canvas even when Luna has rotated or panned it.
export function pointOnImage(e: MouseEvent, canvas: HTMLCanvasElement) {
  const style = getComputedStyle(canvas)
  const x = Math.floor((e.offsetX * canvas.width) / parseFloat(style.width))
  const y = Math.floor((e.offsetY * canvas.height) / parseFloat(style.height))
  return { x: Math.min(canvas.width - 1, Math.max(0, x)), y: Math.min(canvas.height - 1, Math.max(0, y)) }
}

function PixelReadout({
  canvas,
  image,
  active,
  tool,
  copy,
  dpi
}: Pick<Props, 'canvas' | 'image' | 'active' | 'tool' | 'copy' | 'dpi'>) {
  const [pixel, setPixel] = useState<Pixel>()
  const [locked, pin] = useState(false)
  const lens = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 15
    return c
  }, [])
  useEffect(() => {
    setPixel(undefined)
    pin(false)
    if (!active) return
    let frame = 0,
      frozen = false
    const ctx = lens.getContext('2d', { willReadFrequently: true })!
    function sample(e: PointerEvent) {
      const { x, y } = pointOnImage(e, canvas)
      let hex = '',
        rgb = '',
        transform = ''
      if (tool === 'color' || tool === 'zoom') {
        // Sample only the source pixels around the pointer. Never read borders or selections.
        ctx.clearRect(0, 0, 15, 15)
        ctx.drawImage(image, x - 7, y - 7, 15, 15, 0, 0, 15, 15)
        const channels = Array.from(ctx.getImageData(7, 7, 1, 1).data.slice(0, 3))
        hex =
          '#' +
          channels
            .map((n) => n.toString(16).padStart(2, '0'))
            .join('')
            .toUpperCase()
        rgb = 'rgb(' + channels.join(', ') + ')'
        transform = getComputedStyle(canvas).transform
      }
      setPixel({ x, y, hex, rgb, left: e.clientX, top: e.clientY, transform })
    }
    function move(e: PointerEvent) {
      if (frozen || e.buttons) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => sample(e))
    }
    function down(e: PointerEvent) {
      if (tool !== 'color' || e.button !== 0 || canvas.hasAttribute('data-panning')) return
      cancelAnimationFrame(frame)
      sample(e)
      frozen = true
      pin(true)
    }
    function leave() {
      cancelAnimationFrame(frame)
      if (!frozen && tool) setPixel(undefined)
    }
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointerleave', leave)
    return () => {
      cancelAnimationFrame(frame)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointerleave', leave)
    }
  }, [canvas, image, tool, lens, active])
  const coords = pixel
    ? 'X ' + lengthValue(pixel.x, dpi) + '  Y ' + lengthValue(pixel.y, dpi) + (dpi ? ' dp' : ' px')
    : 'X —  Y —'
  return (
    <>
      <button
        disabled={!pixel}
        aria-label="截图坐标"
        title="复制坐标"
        onClick={() => pixel && copy(lengthValue(pixel.x, dpi) + ',' + lengthValue(pixel.y, dpi))}
      >
        <Crosshair size={14} />
        {coords}
      </button>
      {pixel?.hex && (
        <>
          <button title="复制 HEX" onClick={() => copy(pixel.hex)}>
            <i style={{ background: pixel.hex }} />
            {pixel.hex}
          </button>
          <button title="复制 RGB" onClick={() => copy(pixel.rgb)}>
            {pixel.rgb}
          </button>
          {locked && (
            <span className="inspect-locked">
              已锁定<span> · 点击重新取色</span>
            </span>
          )}
          {!locked &&
            createPortal(
              <div
                className="inspect-lens"
                aria-label="像素放大镜"
                style={{
                  left: pixel.left + (pixel.left + 172 > innerWidth ? -164 : 18),
                  top: pixel.top + (pixel.top + 190 > innerHeight ? -185 : 18)
                }}
              >
                <div
                  ref={(el) => {
                    if (el) {
                      lens.style.transform = pixel.transform
                      if (!el.contains(lens)) el.replaceChildren(lens)
                    }
                  }}
                />
                <strong>{pixel.hex}</strong>
              </div>,
              document.querySelector('.shell')!
            )}
        </>
      )}
      {!pixel && tool === 'color' && <span>点击截图锁定颜色</span>}
      {!pixel && tool === 'zoom' && <span>移动到截图上查看像素</span>}
    </>
  )
}

function Converter({ dpi, close }: { dpi: number; close: () => void }) {
  const [value, set] = useState({ px: '', dp: '' })
  function convert(input: string, unit: 'px' | 'dp') {
    const ratio = unit === 'px' ? 160 / dpi : dpi / 160
    const result = Number(input) * ratio
    const output = input !== '' && Number.isFinite(result) ? String(+result.toFixed(3)) : ''
    set(unit === 'px' ? { px: input, dp: output } : { px: output, dp: input })
  }
  return (
    <FlatDialog title="px / dp 换算" onCancel={close} width={360}>
      <div className="inspect-convert">
        <label>
          像素 px
          <input type="number" step="any" value={value.px} onChange={(e) => convert(e.target.value, 'px')} />
        </label>
        <ArrowLeftRight size={16} />
        <label>
          密度无关像素 dp
          <input type="number" step="any" value={value.dp} onChange={(e) => convert(e.target.value, 'dp')} />
        </label>
      </div>
      <div>
        当前屏幕密度 {dpi} dpi · 1 dp = {dpi / 160} px
      </div>
    </FlatDialog>
  )
}

export function InspectorTools(props: Props) {
  const [converting, convert] = useState(false)
  const { active, paused, tool, change, dpi, dp, setDp, anchor, current, autoRefresh } = props
  useEffect(() => {
    if (!active || !dpi) convert(false)
  }, [active, dpi])
  const density = dp ? dpi : undefined
  const gap = anchor?.box && current?.box && current !== anchor ? spacing(anchor.box, current.box) : undefined
  const unit = density ? ' dp' : ' px'
  return (
    <div className="inspect-tools">
      {(
        [
          ['color', '取色器', Pipette],
          ['zoom', '放大镜', ScanSearch],
          ['measure', '测量间距', Ruler]
        ] as const
      ).map(([id, title, Icon]) => (
        <button
          key={id}
          title={title}
          aria-label={title}
          aria-pressed={tool === id}
          onClick={() => change(tool === id ? undefined : id)}
        >
          <Icon size={14} />
          <span className="inspect-tool-name">{title}</span>
        </button>
      ))}
      <select
        aria-label="长度单位"
        title={dpi ? dpi + ' dpi' : '设备未返回屏幕密度，暂时只能使用 px'}
        value={density ? 'dp' : 'px'}
        onChange={(e) => setDp(e.target.value === 'dp')}
      >
        <option value="px">px</option>
        <option value="dp" disabled={!dpi}>
          dp
        </option>
      </select>
      <button
        aria-label="换算 px 和 dp"
        title={dpi ? '换算 px 和 dp · ' + dpi + ' dpi' : '设备未返回屏幕密度'}
        disabled={!dpi}
        onClick={() => convert(true)}
      >
        <ArrowLeftRight size={14} />
      </button>
      {converting && dpi && active && <Converter dpi={dpi} close={() => convert(false)} />}
      {tool === 'measure' ? (
        <div aria-label="间距测量结果" className="inspect-distances">
          {gap ? (
            Object.entries(gap.distances).map(([name, value]) => (
              <span key={name}>
                {name} {lengthValue(value, density)}
                {unit}
              </span>
            ))
          ) : (
            <span>{anchor ? '已选 ' + anchor.name + '，请选择第二个组件' : '在截图或树中选择两个组件'}</span>
          )}
          <button title="结束测量" onClick={() => change()}>
            <X size={14} />
          </button>
        </div>
      ) : (
        <PixelReadout {...props} dpi={density} />
      )}
      <span className="spacer" />
      <Automatic
        reading={props.reading}
        active={active}
        paused={paused || !!tool || converting}
        refresh={autoRefresh}
      />
    </div>
  )
}

export function LocatorDialog({
  code,
  close,
  copy
}: {
  code: ReturnType<typeof locatorCode>
  close: () => void
  copy: (value: string) => void
}) {
  const [lang, set] = useState<'appium' | 'java' | 'u2'>('appium')
  return (
    <FlatDialog
      title="生成定位代码"
      width={540}
      onCancel={close}
      okLabel="复制代码"
      onOk={() => {
        copy(code[lang])
        close()
      }}
    >
      <div className="inspect-code">
        <select value={lang} aria-label="自动化框架" onChange={(e) => set(e.target.value as typeof lang)}>
          <option value="appium">Appium · Python</option>
          <option value="java">UI Automator · Java</option>
          <option value="u2">uiautomator2 · Python</option>
        </select>
        <pre>{code[lang]}</pre>
        <div>
          使用已连接的{' '}
          {lang === 'appium' ? 'driver' : lang === 'java' ? 'UiDevice 对象 device' : '设备对象 d'}
          。仅生成定位代码。
        </div>
        {code.ordinal && <p>当前属性无法唯一定位，代码使用组件序号。列表顺序变化时请重新确认。</p>}
      </div>
    </FlatDialog>
  )
}
