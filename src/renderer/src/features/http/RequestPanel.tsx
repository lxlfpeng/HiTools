import { useState } from 'react'
import { Plus, Trash2, Clock3 } from 'lucide-react'
import { active, emptyRow, hasBody, withQuery, type Draft, type Row } from './request'
import { formatJson } from '../formatJson'
import { alertUser } from '../../components/FlatDialog'

function Fields({ title, rows, change }: { title: string; rows: Row[]; change: (rows: Row[]) => void }) {
  const items = [...rows, emptyRow()]
  function update(i: number, diff: Partial<Row>) {
    const next = items.slice(0, Math.max(rows.length, i + 1))
    next[i] = { ...items[i], ...diff }
    change(next)
  }
  return (
    <div className="http-fields">
      <div className="http-row http-labels">
        <span />
        <span>名称</span>
        <span>值</span>
        <span />
      </div>
      {items.map((row, i) => {
        const label = title + ' ' + (i + 1)
        return (
          <div className={'http-row' + (row.enabled ? '' : ' off')} key={i}>
            {i === rows.length ? (
              <Plus size={15} />
            ) : (
              <input
                type="checkbox"
                aria-label={'启用' + label}
                checked={row.enabled}
                onChange={(e) => update(i, { enabled: e.target.checked })}
              />
            )}
            <input
              aria-label={label + ' 名称'}
              placeholder={i === rows.length ? '添加' + title : '名称'}
              value={row.name}
              onChange={(e) => update(i, { name: e.target.value, original: undefined })}
            />
            <input
              aria-label={label + ' 值'}
              placeholder="输入值"
              value={row.value}
              onChange={(e) => update(i, { value: e.target.value, original: undefined })}
            />
            {i < rows.length && (
              <button
                aria-label={'删除' + label}
                title="删除"
                onClick={() => change(rows.filter((_, index) => index !== i))}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Options<T extends string>({
  items,
  selected,
  onChange
}: {
  items: readonly T[]
  selected: T
  onChange: (item: T) => void
}) {
  return (
    <div className="http-options">
      {items.map((item) => (
        <button key={item} aria-pressed={selected === item} onClick={() => onChange(item)}>
          {item}
        </button>
      ))}
    </div>
  )
}

export function RequestPanel({ draft, change }: { draft: Draft; change: (data: Partial<Draft>) => void }) {
  const [tab, select] = useState(0)
  const { query, headers, method, kind, auth, text } = draft
  const canSendBody = hasBody(method)
  const tabs = ['查询参数', '请求头', '请求体', '鉴权']
  const counts = [
    query.filter(active).length,
    headers.filter(active).length,
    canSendBody && kind !== '无' ? kind : '',
    auth !== '无' ? '1' : ''
  ]
  function pretty() {
    try {
      change({ text: formatJson(text, 2) })
    } catch (error) {
      alertUser('JSON 格式有误', (error as Error).message)
    }
  }
  return (
    <section className="http-pane">
      <div className="http-bar">
        <div role="tablist" aria-label="请求配置">
          {tabs.map((name, i) => (
            <button key={name} role="tab" aria-selected={i === tab} onClick={() => select(i)}>
              {name}
              {!!counts[i] && <small>{counts[i]}</small>}
            </button>
          ))}
        </div>
        <label className="http-timeout">
          <Clock3 size={14} />
          超时
          <select
            aria-label="超时"
            value={draft.timeout}
            onChange={(e) => change({ timeout: Number(e.target.value) })}
          >
            {[1, 5, 10, 15, 30, 60, 120].map((n) => (
              <option key={n} value={n}>
                {n} 秒
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="http-content" role="tabpanel" key={tab}>
        {tab === 0 && (
          <Fields
            title="参数"
            rows={query}
            change={(rows) => change({ query: rows, url: withQuery(draft.url, rows) })}
          />
        )}
        {tab === 1 && <Fields title="请求头" rows={headers} change={(headers) => change({ headers })} />}
        {tab === 2 &&
          (!canSendBody ? (
            <div className="http-message">{method} 请求不发送请求体</div>
          ) : (
            <>
              <div className="http-sub">
                <Options
                  items={['无', 'JSON', '文本', '表单'] as const}
                  selected={kind}
                  onChange={(kind) => change({ kind })}
                />
                {kind === 'JSON' && (
                  <button disabled={!text} onClick={pretty}>
                    格式化
                  </button>
                )}
                {kind === '表单' && <span>application/x-www-form-urlencoded</span>}
              </div>
              {kind === '表单' ? (
                <Fields title="字段" rows={draft.form} change={(form) => change({ form })} />
              ) : kind === '无' ? (
                <div className="http-message">当前请求不包含请求体</div>
              ) : (
                <textarea
                  aria-label="请求体"
                  spellCheck={false}
                  value={text}
                  placeholder={kind === 'JSON' ? '输入 JSON，例如 {"name": "HiTools"}' : '输入文本内容'}
                  onChange={(e) => change({ text: e.target.value })}
                />
              )}
            </>
          ))}
        {tab === 3 && (
          <>
            <div className="http-sub">
              <Options
                items={['无', 'Bearer Token', 'Basic Auth'] as const}
                selected={auth}
                onChange={(auth) => change({ auth })}
              />
            </div>
            {auth === '无' ? (
              <div className="http-message">未启用自动鉴权</div>
            ) : (
              <div className="http-auth">
                {auth === 'Bearer Token' ? (
                  <label>
                    Token
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="仅填写令牌，自动添加 Bearer 前缀"
                      value={draft.token}
                      onChange={(e) => change({ token: e.target.value })}
                    />
                  </label>
                ) : (
                  <>
                    <label>
                      用户名
                      <input
                        autoComplete="off"
                        value={draft.user}
                        onChange={(e) => change({ user: e.target.value })}
                      />
                    </label>
                    <label>
                      密码
                      <input
                        type="password"
                        autoComplete="off"
                        value={draft.password}
                        onChange={(e) => change({ password: e.target.value })}
                      />
                    </label>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
