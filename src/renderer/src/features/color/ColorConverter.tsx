import { useState, type PointerEvent } from 'react'
import { Copy as CopyIcon, Palette, RotateCcw } from 'lucide-react'
import { Copy } from '../shared'
import { formatColor, parseColor, type Color, type Format } from './convert'
import './color.scss'

const fields: { format: Format; label: string; hint: string; error: string }[] = [
  { format: 'hex', label: 'HEX', hint: '#RRGGBB 或 #RRGGBBAA', error: '请输入 3、4、6 或 8 位十六进制色值' },
  {
    format: 'rgb',
    label: 'RGB',
    hint: '红、绿、蓝',
    error: 'RGB 分量为 0–255 或 0–100%，不透明度为 0–1 或百分比'
  },
  {
    format: 'hsl',
    label: 'HSL',
    hint: '色相、饱和度、亮度',
    error: '示例 hsl(210, 80%, 60%) 或 hsla(210, 80%, 60%, 0.5)'
  },
  {
    format: 'hsv',
    label: 'HSV',
    hint: '色相、饱和度、明度',
    error: '示例 hsv(210, 80%, 60%) 或 hsva(210, 80%, 60%, 0.5)'
  },
  { format: 'argb', label: 'Android ARGB', hint: '#AARRGGBB', error: '请输入 #ARGB、#AARRGGBB 或 0xAARRGGBB' }
]
const presets = [
  '#F43F5E',
  '#F97316',
  '#FBBF24',
  '#22C55E',
  '#14B8A6',
  '#0EA5E9',
  '#386DF6',
  '#8B5CF6',
  '#D946EF',
  '#64748B',
  '#000000',
  '#FFFFFF'
]
const initial = parseColor('hex', '#386DF6')!

function Picker({ color, hex, change }: { color: Color; hex: string; change: (next: Color) => void }) {
  function pick(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const clamp = (n: number) => Math.min(1, Math.max(0, n))
    change({
      ...color,
      s: clamp((event.clientX - bounds.left) / bounds.width),
      v: clamp(1 - (event.clientY - bounds.top) / bounds.height)
    })
  }

  return (
    <section className="color-picker" aria-label="调色板">
      <div className="color-current">
        <span className="color-checker">
          <span style={{ backgroundColor: hex }} />
        </span>
        <output aria-label="当前颜色">{hex}</output>
      </div>
      <div
        className="color-plane"
        style={{ backgroundColor: 'hsl(' + color.h + ' 100% 50%)' }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          pick(event)
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event)
        }}
      >
        <span style={{ left: color.s * 100 + '%', top: (1 - color.v) * 100 + '%' }} />
      </div>
      <label>
        色相
        <input
          type="range"
          aria-label="色相"
          min={0}
          max={360}
          value={Math.round(color.h)}
          onChange={(event) => change({ ...color, h: event.target.valueAsNumber })}
        />
        <span>{Math.round(color.h)}°</span>
      </label>
      <label>
        不透明度
        <input
          type="range"
          aria-label="不透明度"
          className="color-checker"
          min={0}
          max={100}
          value={Math.round(color.a * 100)}
          style={{
            background: 'linear-gradient(to right, transparent, ' + hex.slice(0, 7) + '), var(--checker)'
          }}
          onChange={(event) => change({ ...color, a: event.target.valueAsNumber / 100 })}
        />
        <span>{Math.round(color.a * 100)}%</span>
      </label>
      <div className="color-presets" role="group" aria-label="常用颜色">
        {presets.map((value) => (
          <button
            key={value}
            title={value}
            aria-pressed={hex.slice(0, 7) === value}
            onClick={() => change({ ...parseColor('hex', value)!, a: color.a })}
            style={{ backgroundColor: value }}
          />
        ))}
      </div>
    </section>
  )
}

export default function ColorConverter() {
  const [saved, setSaved] = useState(initial)
  const [draft, setDraft] = useState<{ format: Format; text: string } | null>(null)
  const parsed = draft ? parseColor(draft.format, draft.text) : saved
  const color = parsed ?? saved
  const values = formatColor(color)

  function change(next: Color) {
    setSaved(next)
    setDraft(null)
  }

  return (
    <div className="tool color-page">
      <header>
        <span className="tile pink">
          <Palette />
        </span>
        <div>
          <h1>颜色值转换</h1>
          <p>编辑任意一种格式，其他色值会同步更新。</p>
        </div>
        <button onClick={() => change(initial)}>
          <RotateCcw size={15} />
          重置
        </button>
      </header>
      <div className="color-layout">
        <Picker color={color} hex={values.hex} change={change} />
        <section className="color-fields" aria-label="颜色格式">
          {fields.map(({ format, label, hint, error }) => {
            const editing = draft?.format === format
            const invalid = editing && !parsed
            return (
              <div key={format} role="group" aria-label={label}>
                <label htmlFor={'color-' + format}>
                  {label}
                  <small>{hint}</small>
                </label>
                <div className="color-value">
                  <input
                    id={'color-' + format}
                    aria-label={label}
                    spellCheck={false}
                    autoComplete="off"
                    maxLength={128}
                    value={editing ? draft.text : values[format]}
                    aria-invalid={invalid}
                    aria-describedby={invalid ? 'color-error' : undefined}
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => setDraft({ format, text: event.target.value })}
                    onBlur={() => {
                      if (editing && parsed) change(parsed)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setDraft(null)
                      if (event.key === 'Enter' && parsed) event.currentTarget.blur()
                    }}
                  />
                  <Copy
                    key={values[format]}
                    value={parsed ? values[format] : ''}
                    icon={<CopyIcon size={15} />}
                  />
                </div>
                {invalid && (
                  <p role="alert" id="color-error">
                    {error}
                  </p>
                )}
              </div>
            )
          })}
        </section>
      </div>
    </div>
  )
}
