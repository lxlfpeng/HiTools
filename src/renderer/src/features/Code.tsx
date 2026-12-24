import { useRef, useState } from 'react'
import type { EditorView } from '@codemirror/view'
import { Split } from '../components/widgets'
import { Tabs, Copy, useCommand } from './shared'
import { CodeEditor } from './code/CodeEditor'
import { languages, fileLanguage, extensions } from './code/languages'
import { useToolDormant } from './useDormant'
import { useWorkerJob } from './useWorkerJob'
import './code/code.scss'

export default function Code() {
  const [language, select] = useState(languages[0])
  const [indent, setIndent] = useState(2)
  const [uppercase, setUppercase] = useState(false)
  const [wrap, setWrap] = useState(true)
  const [hasText, setHasText] = useState(false)
  const [output, setOutput] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const input = useRef<EditorView | null>(null)
  const revision = useRef(0)
  const job = useWorkerJob()
  const dormant = useToolDormant('format')
  function reset() {
    revision.current++
    job.cancel()
    setOutput('')
    setError('')
  }
  function replace(value: string) {
    const view = input.current!
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      selection: { anchor: 0 },
      scrollIntoView: true
    })
    view.focus()
  }
  async function paste() {
    const id = revision.current
    try {
      const value = await window.desktop.pasteText()
      if (id !== revision.current || !value) return
      const view = input.current!
      view.dispatch(view.state.replaceSelection(value), { scrollIntoView: true })
      view.focus()
    } catch {
      setError('读取剪贴板失败')
    }
  }
  async function open() {
    const id = ++revision.current
    try {
      const file = await window.desktop.openText()
      if (!file || revision.current !== id) return
      select(fileLanguage(file.name) ?? language)
      replace(file.text)
    } catch {
      if (id === revision.current) setError('读取文件失败，请检查文件编码')
    }
  }
  async function save() {
    if (!output || saving) return
    setSaving(true)
    try {
      await window.desktop.saveText(output, 'formatted.' + extensions[language][0])
    } catch {
      setError('保存文件失败')
    } finally {
      setSaving(false)
    }
  }
  function run() {
    if (!hasText || job.busy) return
    reset()
    job.run<{ value?: string; error?: string }>(
      new Worker(new URL('./code/format.worker.ts', import.meta.url), { type: 'module' }),
      { text: input.current!.state.doc.toString(), language, indent, uppercase },
      (data) => {
        setOutput(data.value ?? '')
        setError(data.error ?? '')
      },
      () => setError('格式化失败，请检查原文')
    )
  }
  useCommand('format', (cmd) => {
    if (cmd === 'open') void open()
    if (cmd === 'save') void save()
    if (cmd === 'clear') replace('')
    if (cmd === 'format') run()
  })
  const settings = { language, wrap, indent }
  return (
    <div
      className="flat-page code-page"
      onKeyDownCapture={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          run()
        }
      }}
    >
      <Tabs
        items={languages}
        index={languages.indexOf(language)}
        select={(i) => {
          if (languages[i] !== language) {
            reset()
            select(languages[i])
          }
        }}
      />
      <div className="flat-toolbar">
        <button
          className="primary"
          title="格式化 (Ctrl / ⌘ + Enter)"
          disabled={!hasText || job.busy}
          onClick={run}
        >
          格式化
        </button>
        {job.busy && <button onClick={reset}>取消</button>}
        <i />
        <label>
          缩进{' '}
          <select
            value={indent}
            onChange={(e) => {
              reset()
              setIndent(Number(e.target.value))
            }}
          >
            <option value={2}>2 空格</option>
            <option value={4}>4 空格</option>
          </select>
        </label>
        {language === 'SQL' && (
          <label>
            <input
              type="checkbox"
              checked={uppercase}
              onChange={() => {
                reset()
                setUppercase(!uppercase)
              }}
            />
            关键字大写
          </label>
        )}
        <label>
          <input type="checkbox" checked={wrap} onChange={() => setWrap(!wrap)} />
          自动换行
        </label>
      </div>
      <Split
        ratio={0.5}
        min={270}
        rest={285}
        first={
          <div className="flat-column">
            <div className="flat-row">
              <b className="space">原始代码</b>
              <button onClick={paste}>粘贴</button>
              <button onClick={() => replace('')}>清空</button>
              <button onClick={open}>打开文件</button>
            </div>
            <CodeEditor
              {...settings}
              editor={input}
              onEdit={(value) => {
                reset()
                setHasText(value)
              }}
            />
          </div>
        }
        second={
          <div className="flat-column">
            <div className="flat-row">
              <b className="space">格式化结果</b>
              <button disabled={!output} onClick={() => replace(output)}>
                用作输入
              </button>
              <Copy value={output} />
              <button disabled={!output || saving} onClick={save}>
                保存文件
              </button>
            </div>
            {!dormant && <CodeEditor {...settings} value={output} />}
          </div>
        }
      />
      <small role="status" className={error ? 'error' : 'muted'} title={error}>
        {error ||
          (job.busy
            ? '正在格式化…'
            : output
              ? '格式化完成'
              : '按 ' + (window.desktop.platform === 'darwin' ? '⌘' : 'Ctrl') + ' + Enter 格式化')}
      </small>
    </div>
  )
}
