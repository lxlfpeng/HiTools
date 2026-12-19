import { useState } from 'react'
import { Button } from 'antd'
import { Copy } from 'lucide-react'
import styles from './Editor.module.scss'

export function Result({ value, title = '结果' }: { value: string; title?: string }) {
  const [status, setStatus] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus('已复制')
    } catch {
      setStatus('请手动复制')
    }
    setTimeout(() => setStatus(''), 1600)
  }
  return (
    <div className={styles.pane}>
      <div>
        {title}
        <Button size="small" type="text" icon={<Copy size={14} />} disabled={!value} onClick={copy}>
          {status || '复制'}
        </Button>
      </div>
      <textarea aria-label={title} readOnly value={value} spellCheck={false} placeholder="结果将在这里显示" />
    </div>
  )
}
