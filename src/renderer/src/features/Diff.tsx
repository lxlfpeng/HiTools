import { useLayoutEffect, useRef, useState } from 'react'
import { Tabs, useCommand } from './shared'
import { useWorkerJob } from './useWorkerJob'
import type { Comparison, Response } from './diff/compare.worker'
import type { Side } from './diff/model'
import { DiffResult } from './diff/DiffResult'
import './diff/diff.scss'

interface Source {
  text: string
  name?: string
  loading?: boolean
}
const sides = ['left', 'right'] as const
const names = { left: '原始文本', right: '新版文本' }

export default function Diff() {
  const [sources, setSources] = useState<Record<Side, Source>>({ left: { text: '' }, right: { text: '' } })
  const [json, setJson] = useState(false)
  const [ignoreCase, setIgnoreCase] = useState(false)
  const [trim, setTrim] = useState(false)
  const [unordered, setUnordered] = useState(false)
  const [result, setResult] = useState<Comparison>()
  const [issue, setIssue] = useState<{ side: Side; error: string; offset?: number }>()
  const active = useRef<Side>('left')
  const revisions = useRef({ left: 0, right: 0 })
  const inputs = useRef<Record<Side, HTMLTextAreaElement | null>>({ left: null, right: null })
  const job = useWorkerJob()
  const ready = !!(sources.left.text || sources.right.text) && !sources.left.loading && !sources.right.loading
  const showing = !!result || job.busy

  useLayoutEffect(() => {
    if (!issue) return
    const input = inputs.current[issue.side]!
    input.focus()
    if (issue.offset !== undefined) input.setSelectionRange(issue.offset, issue.offset)
  }, [issue])
  function edit() {
    job.cancel()
    setResult(undefined)
    setIssue(undefined)
  }
  function change(side: Side, text: string, name?: string) {
    edit()
    active.current = side
    revisions.current[side]++
    setSources((prev) => ({ ...prev, [side]: { text, name } }))
  }
  function swap() {
    edit()
    revisions.current.left++
    revisions.current.right++
    setSources({ left: sources.right, right: sources.left })
  }
  async function open(side: Side) {
    edit()
    active.current = side
    const id = ++revisions.current[side]
    function loading(value: boolean) {
      setSources((prev) => ({ ...prev, [side]: { ...prev[side], loading: value } }))
    }
    loading(true)
    try {
      const file = await window.desktop.openText()
      if (file && id === revisions.current[side]) change(side, file.text.replace(/\r\n?/g, '\n'), file.name)
    } catch {
      if (id === revisions.current[side]) setIssue({ side, error: '读取失败，请检查文件编码' })
    } finally {
      if (id === revisions.current[side]) loading(false)
    }
  }
  async function paste(side: Side) {
    const id = revisions.current[side]
    try {
      const value = await window.desktop.pasteText()
      if (!value || id !== revisions.current[side]) return
      const input = inputs.current[side]!
      input.setRangeText(value, input.selectionStart, input.selectionEnd, 'end')
      change(side, input.value)
      input.focus()
    } catch {
      if (id === revisions.current[side]) setIssue({ side, error: '读取剪贴板失败' })
    }
  }
  function compare() {
    if (!ready || showing) return
    setIssue(undefined)
    job.run<Response>(
      new Worker(new URL('./diff/compare.worker.ts', import.meta.url), { type: 'module' }),
      { left: sources.left.text, right: sources.right.text, json, ignoreCase, trim, unordered },
      (data) => {
        if ('result' in data) setResult(data.result)
        else setIssue(data)
      },
      () => setIssue({ side: 'left', error: '对比失败，请重试' })
    )
  }
  useCommand('diff', (cmd) => {
    if (cmd === 'open') void open(active.current)
    if (cmd === 'clear' && !showing) {
      const focused = sides.find((side) => inputs.current[side] === document.activeElement)
      if (focused) change(focused, '')
    }
  })
  return (
    <div className="flat-page diff-page">
      <Tabs
        items={['编辑文本', '对比结果']}
        index={showing ? 1 : 0}
        disabled={ready ? undefined : 1}
        select={(i) => {
          if (i) compare()
          else if (showing) edit()
        }}
      />
      <div className="diff-edit" hidden={showing}>
        <div className="flat-toolbar">
          <button
            aria-pressed={!json}
            onClick={() => {
              setJson(false)
              setIssue(undefined)
            }}
          >
            文本对比
          </button>
          <button
            aria-pressed={json}
            onClick={() => {
              setJson(true)
              setIssue(undefined)
            }}
          >
            JSON 对比
          </button>
          <i />
          <button className="primary" title="开始对比 (Ctrl / ⌘ + Enter)" disabled={!ready} onClick={compare}>
            开始对比
          </button>
          <button disabled={!ready} onClick={swap}>
            交换左右
          </button>
          <i />
          {json ? (
            <label>
              <input type="checkbox" checked={unordered} onChange={() => setUnordered(!unordered)} />
              忽略数组顺序
            </label>
          ) : (
            <>
              <label>
                <input type="checkbox" checked={ignoreCase} onChange={() => setIgnoreCase(!ignoreCase)} />
                忽略大小写
              </label>
              <label>
                <input type="checkbox" checked={trim} onChange={() => setTrim(!trim)} />
                忽略行首尾空白
              </label>
            </>
          )}
        </div>
        <div className="diff-panes">
          {sides.map((side) => {
            const source = sources[side]
            const error = issue?.side === side ? issue.error : ''
            return (
              <div key={side} className="flat-column">
                <div className="flat-row">
                  <b className="space">{names[side]}</b>
                  <button onClick={() => paste(side)}>粘贴</button>
                  <button onClick={() => change(side, '')}>清空</button>
                  <button disabled={source.loading} onClick={() => open(side)}>
                    打开文件
                  </button>
                </div>
                <textarea
                  ref={(el) => {
                    inputs.current[side] = el
                  }}
                  aria-label={names[side]}
                  spellCheck={false}
                  placeholder={json ? '输入 JSON 值' : '输入或粘贴' + names[side]}
                  value={source.text}
                  onFocus={() => {
                    active.current = side
                  }}
                  onChange={(e) => change(side, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      compare()
                    }
                  }}
                />
                <small role="status" className={error ? 'error' : 'muted'}>
                  {error || (source.loading ? '正在读取…' : source.name)}
                </small>
              </div>
            )
          })}
        </div>
      </div>
      {job.busy && (
        <div className="flat-toolbar">
          正在对比…<button onClick={edit}>取消</button>
        </div>
      )}
      {result && (
        <DiffResult
          result={result}
          left={sources.left.text}
          right={sources.right.text}
          unordered={unordered}
          normalized={trim || ignoreCase}
        />
      )}
    </div>
  )
}
