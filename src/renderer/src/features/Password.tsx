import { useState } from 'react'
import { Eye, EyeOff, RefreshCw, ShieldCheck } from 'lucide-react'
import { useApp } from '../store'
import { Copy, Tabs } from './shared'
import { generatePassword, limits, type Group, type Recipe } from './password/generate'
import wordList from './password/agwordlist.txt?raw'
import './password/password.scss'

const words = wordList.trim().split(/\r?\n/)
const groups: [Group, string, string][] = [
  ['upper', '大写字母', 'A–Z'],
  ['lower', '小写字母', 'a–z'],
  ['digits', '数字', '0–9'],
  ['symbols', '符号', '!@.-_*']
]
const defaults: Recipe[] = [
  { mode: 'random', length: 20, groups: groups.map(([key]) => key), excludeSimilar: true },
  { mode: 'memorable', length: 6, separator: '-', capitalize: false },
  { mode: 'pin', length: 6 }
]

function generate(recipe: Recipe) {
  try {
    return generatePassword(recipe, words)
  } catch {
    return null
  }
}

function Preview({
  recipe,
  hidden,
  toggle,
  error
}: {
  recipe: Recipe
  hidden: boolean
  toggle: () => void
  error: string
}) {
  const [result, setResult] = useState(() => (error ? null : generate(recipe)))
  const [revision, setRevision] = useState(0)
  const value = result?.value ?? ''
  const visibility = hidden ? '显示密码' : '隐藏密码'
  return (
    <section className="flat-column">
      <div className="flat-row">
        <b>生成结果</b>
        <small className="muted space">{result && value.length + ' 个字符'}</small>
        <button onClick={toggle} aria-label={visibility} title={visibility}>
          {hidden ? <Eye size={17} /> : <EyeOff size={17} />}
        </button>
      </div>
      <div className="password-preview tone">
        {result ? (
          <output aria-label="生成结果" aria-live="off" className={hidden ? 'masked' : recipe.mode}>
            {hidden
              ? '•'.repeat(value.length)
              : value.split(/(\d+|[^a-zA-Z\d]+)/).map((part, index) => (
                  <span
                    key={index}
                    className={/\d/.test(part) ? 'digit' : /[^a-zA-Z]/.test(part) ? 'symbol' : ''}
                  >
                    {part}
                  </span>
                ))}
          </output>
        ) : (
          <span className="error" role="alert">
            {error || '无法安全生成密码，请重试'}
          </span>
        )}
      </div>
      <div className="flat-toolbar">
        <small className="muted space" title="根据当前规则下等概率结果的数量计算">
          {result && '信息熵 ≈ ' + result.bits.toFixed(1) + ' bit'}
        </small>
        <button
          disabled={!!error}
          onClick={() => {
            setResult(generate(recipe))
            setRevision(revision + 1)
          }}
        >
          <RefreshCw size={14} />
          重新生成
        </button>
        <Copy key={revision} value={value} label="复制密码" className="primary" />
      </div>
    </section>
  )
}

export default function Password() {
  const active = useApp((s) => s.routes[s.cursor] === 'password')
  const [index, setIndex] = useState(0)
  const [recipes, setRecipes] = useState(defaults)
  const [hidden, setHidden] = useState(false)
  const [draft, setDraft] = useState<string>()
  const recipe = recipes[index]
  const { mode, length } = recipe
  const { min, max } = limits[mode]
  const label = mode === 'memorable' ? '单词数量' : mode === 'pin' ? 'PIN 位数' : '密码长度'
  const requested = draft === undefined ? length : Number(draft)
  const invalid = !Number.isInteger(requested) || requested < min || requested > max
  const preview = invalid ? recipe : { ...recipe, length: requested }
  function update(next: Recipe) {
    setRecipes(recipes.map((item, i) => (i === index ? next : item)))
  }
  return (
    <div className="flat-page password-page">
      <Tabs
        items={['随机密码', '易记密码', 'PIN']}
        index={index}
        select={(next) => {
          if (next !== index) setDraft(undefined)
          setIndex(next)
        }}
      />
      <div className="password-body">
        {/* The workspace keeps inactive tools mounted. Drop the secret when navigating away. */}
        {active && (
          <Preview
            key={JSON.stringify([preview, invalid])}
            recipe={preview}
            error={invalid ? label + '须为 ' + min + ' 至 ' + max + ' 之间的整数' : ''}
            hidden={hidden}
            toggle={() => setHidden(!hidden)}
          />
        )}
        <section className="password-settings">
          <b>生成设置</b>
          <div className="password-setting">
            <span>{label}</span>
            <div className="password-length">
              <small className="muted">{min}</small>
              <input
                type="range"
                aria-label={label}
                min={min}
                max={max}
                value={preview.length}
                onChange={(e) => {
                  setDraft(undefined)
                  update({ ...recipe, length: e.target.valueAsNumber })
                }}
              />
              <small className="muted">{max}</small>
              <input
                type="number"
                aria-label={label}
                value={draft ?? length}
                min={min}
                max={max}
                required
                aria-invalid={invalid}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                }}
                onBlur={() => {
                  if (invalid) return
                  update(preview)
                  setDraft(undefined)
                }}
              />
            </div>
          </div>
          {recipe.mode === 'random' && (
            <>
              <div className="password-setting">
                <span>包含字符</span>
                <div className="password-groups">
                  {groups.map(([key, name, example]) => {
                    const checked = recipe.groups.includes(key)
                    return (
                      <label key={key}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={checked && recipe.groups.length === 1}
                          onChange={() =>
                            update({
                              ...recipe,
                              groups: checked
                                ? recipe.groups.filter((group) => group !== key)
                                : [...recipe.groups, key]
                            })
                          }
                        />
                        {name}
                        <small className="muted">{example}</small>
                      </label>
                    )
                  })}
                </div>
              </div>
              <div className="password-setting">
                <span>可读性</span>
                <label>
                  <input
                    type="checkbox"
                    checked={recipe.excludeSimilar}
                    onChange={(e) => update({ ...recipe, excludeSimilar: e.target.checked })}
                  />
                  排除易混淆字符 <small className="muted">0 O 1 I l 5 S</small>
                </label>
              </div>
            </>
          )}
          {recipe.mode === 'memorable' && (
            <>
              <label className="password-setting">
                <span>分隔符</span>
                <select
                  value={recipe.separator}
                  onChange={(e) =>
                    update({ ...recipe, separator: e.target.value as typeof recipe.separator })
                  }
                >
                  <option value="-">连字符 ( - )</option>
                  <option value="_">下划线 ( _ )</option>
                  <option value=".">句点 ( . )</option>
                  <option value=" ">空格</option>
                </select>
              </label>
              <div className="password-setting">
                <span>单词格式</span>
                <label>
                  <input
                    type="checkbox"
                    checked={recipe.capitalize}
                    onChange={(e) => update({ ...recipe, capitalize: e.target.checked })}
                  />
                  每个单词首字母大写
                </label>
              </div>
            </>
          )}
          {mode === 'pin' && <small className="muted">PIN 仅包含数字，可能以 0 开头。</small>}
        </section>
        <small className="muted">
          <ShieldCheck size={15} />
          仅在本机生成，不保存密码历史
        </small>
      </div>
    </div>
  )
}
