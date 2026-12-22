import { useLayoutEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, Plus } from 'lucide-react'
import type { Explanation } from './explain'

export function ExplanationPanel({
  name,
  info,
  addRule
}: {
  name: string
  info: Explanation
  addRule: (name: string) => void
}) {
  const [expanded, expand] = useState(false)
  const [long, overflow] = useState(false)
  const [notice, notify] = useState('')
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (expanded) return
    const el = content.current!
    const check = () => overflow(el.scrollHeight > el.clientHeight + 1)
    const observer = new ResizeObserver(check)
    observer.observe(el)
    check()
    return () => observer.disconnect()
  }, [expanded, info.summary, info.text])
  async function copy(text: string, label: string) {
    try {
      await window.desktop.copyText(text)
      notify(label + '已复制')
    } catch {
      notify('复制失败，请重试')
    }
  }
  return (
    <div className="stat-explanation">
      <div className="stat-identity">
        {info.meta}
        {info.risk && (
          <span
            className="stat-risk"
            data-risk={info.risk}
            title="HiTools 按权限能力估计的风险，不代表应用行为。系统权限以 Android SDK 为参考，实际授权条件取决于设备、系统及目标版本。"
          >
            风险{info.risk === '未知' ? '未知' : ' · ' + info.risk}
          </span>
        )}
      </div>
      <div className="stat-description" ref={content} data-expanded={expanded}>
        {info.summary && <strong>{info.summary}</strong>}
        {info.summary ? expanded && <div className="stat-original">{info.text}</div> : info.text}
      </div>
      {info.risk && <small>仅统计清单声明，未核实授权或使用情况。风险为本地估计。</small>}
      <div className="stat-tools">
        {(info.summary || long || expanded) && (
          <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
            {expanded ? '收起' : '展开更多'}
          </button>
        )}
        {info.link && (
          <button
            title={info.link}
            onClick={() => window.desktop.openApkProject(info.link!).catch(() => notify('无法打开来源链接'))}
          >
            <ExternalLink size={13} />
            {new URL(info.link).hostname === 'github.com' ? '查看开源项目' : '查看来源'}
          </button>
        )}
        {info.addRule && (
          <button onClick={() => addRule(name)}>
            <Plus size={13} />
            添加自定义规则
          </button>
        )}
        <button title="复制名称" onClick={() => copy(name, '名称')}>
          <Copy size={12} />
          复制名称
        </button>
        <button
          title="复制说明"
          onClick={() => copy([info.meta, info.summary, info.text].filter(Boolean).join('\n'), '说明')}
        >
          复制说明
        </button>
      </div>
      {notice && <small role="status">{notice}</small>}
    </div>
  )
}
