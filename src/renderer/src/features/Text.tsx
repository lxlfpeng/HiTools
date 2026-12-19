import { useEffect, useRef, useState } from 'react'
import { modes, options, processText, stats } from './textOps'
import { Tabs, Copy, useCommand, paste } from './shared'
import { Split } from '../components/widgets'

export default function Text() {
  const [mode, setMode] = useState(0)
  const [index, setIndex] = useState(0)
  const [text, set] = useState('')
  const [output, write] = useState('')
  const [error, message] = useState('')
  const [links, protectLinks] = useState(true)
  const [numbers, protectNumbers] = useState(true)
  const input = useRef<HTMLTextAreaElement>(null)
  const job = useRef<Worker | null>(null)
  const revision = useRef(0)
  const [counts, report] = useState<ReturnType<typeof stats> | null>(stats(''))
  const [busy, working] = useState(false)
  useEffect(
    () => () => {
      job.current?.terminate()
    },
    []
  )
  useEffect(() => {
    if (text.length <= 8192) {
      report(stats(text))
      return
    }
    report(null)
    let worker: Worker | undefined
    const timer = setTimeout(() => {
      worker = new Worker(new URL('./text.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }) => {
        report(data)
        worker?.terminate()
      }
      worker.postMessage({ stats: true, text })
    }, 150)
    return () => {
      clearTimeout(timer)
      worker?.terminate()
    }
  }, [text])
  function reset() {
    job.current?.terminate()
    job.current = null
    working(false)
    write('')
    message('')
  }
  function change(value: string) {
    revision.current++
    set(value)
    reset()
  }
  function run(reverse: boolean) {
    reset()
    const failed = () => message('无效的 ' + options[mode][index] + ' 编码，请检查原始文本')
    if (text.length <= 8192) {
      try {
        write(processText(text, mode, index, reverse, links, numbers))
      } catch {
        failed()
      }
      return
    }
    working(true)
    const worker = (job.current = new Worker(new URL('./text.worker.ts', import.meta.url), {
      type: 'module'
    }))
    function finish(value: string | null) {
      if (job.current !== worker) return
      worker.terminate()
      job.current = null
      working(false)
      if (value === null) failed()
      else write(value)
    }
    worker.onmessage = ({ data }) => finish(data)
    worker.onerror = () => finish(null)
    worker.postMessage({ text, mode, index, reverse, links, numbers })
  }
  async function open() {
    const id = ++revision.current
    try {
      const file = await window.desktop.openText()
      if (file && revision.current === id) change(file.text)
    } catch {
      if (revision.current === id) message('读取失败，请检查文件和 UTF-8 编码')
    }
  }
  async function save() {
    try {
      if (output) await window.desktop.saveText(output, '')
    } catch {
      message('保存文件失败')
    }
  }
  useCommand('text', (cmd) => {
    if (cmd === 'open') void open()
    if (cmd === 'save') void save()
  })

  const source = (
    <div className="flat-column">
      <div className="flat-row">
        <b className="space">原始文本</b>
        <button onClick={() => paste(input.current!, change)}>粘贴</button>
        <button onClick={() => change('')}>清空</button>
        <button onClick={open}>打开文件</button>
      </div>
      <textarea
        spellCheck={false}
        ref={input}
        aria-label="输入"
        value={text}
        onChange={(e) => change(e.target.value)}
      />
      <div className="text-actions">
        <button disabled={!text || busy} onClick={() => run(false)}>
          {mode === 0 ? (index === 3 ? '添加转义' : '编码') : mode === 1 ? '处理' : '转换'}
        </button>
        {mode === 0 && (
          <button disabled={!text || busy} onClick={() => run(true)}>
            {index === 3 ? '移除转义' : '解码'}
          </button>
        )}
      </div>
    </div>
  )
  return (
    <div className="flat-page text-page">
      <Tabs
        items={modes}
        index={mode}
        select={(i) => {
          setMode(i)
          setIndex(0)
          reset()
        }}
      />
      <div className="flat-toolbar">
        {options[mode].map((name, i) => (
          <button
            key={name}
            aria-pressed={i === index}
            onClick={() => {
              setIndex(i)
              reset()
            }}
          >
            {name}
          </button>
        ))}
        {mode === 4 && (
          <>
            <i />
            <label>
              <input
                type="checkbox"
                checked={links}
                onChange={() => {
                  protectLinks(!links)
                  reset()
                }}
              />
              保护网址和邮箱
            </label>
            <label>
              <input
                type="checkbox"
                disabled={index !== 1}
                checked={numbers}
                onChange={() => {
                  protectNumbers(!numbers)
                  reset()
                }}
              />
              保护数字中的符号
            </label>
          </>
        )}
      </div>
      <Split
        vertical
        first={source}
        ratio={0.535}
        second={
          <div className="flat-column">
            <div className="flat-row">
              <b>处理结果</b>
              <span className={error ? 'error space' : 'muted space'}>{busy ? '处理中…' : error}</span>
              <button
                disabled={!output}
                onClick={() => {
                  change(output)
                  input.current?.focus()
                }}
              >
                用作输入
              </button>
              <Copy value={output} />
              <button disabled={!output} onClick={save}>
                保存文件
              </button>
            </div>
            <textarea aria-label="结果" readOnly value={output} />
          </div>
        }
      />
      <small className="muted">
        {counts ? (
          <>
            原文　字符 {counts.characters}　 UTF-8 字节 {counts.bytes}　 行 {counts.lines}　 汉字 {counts.han}
            　 英文字母 {counts.english}　 数字 {counts.digits}
          </>
        ) : (
          '正在统计…'
        )}
      </small>
    </div>
  )
}
