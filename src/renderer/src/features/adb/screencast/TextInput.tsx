import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { maxTextBytes, textSize } from '../../../../../shared/screencast'

export function TextInput({ close, send }: { close: () => void; send: (value: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, set] = useState('')
  const size = textSize(text)
  const tooLong = size > maxTextBytes
  useEffect(() => {
    dialog.current?.showModal()
    dialog.current?.querySelector('textarea')?.focus()
  }, [])
  return (
    <dialog className="cast-text" ref={dialog} aria-label="输入文本" onCancel={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (size && !tooLong) send(text)
        }}
      >
        <h2>
          输入文本
          <button type="button" title="关闭" onClick={close}>
            <X />
          </button>
        </h2>
        <p>请先在手机上选中输入框。发送会替换当前设备的剪贴板内容并尝试粘贴。</p>
        <textarea
          aria-label="发送内容"
          value={text}
          placeholder="输入或粘贴文本，回车换行"
          rows={5}
          spellCheck={false}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <p className={tooLong ? 'cast-excess' : ''}>
          {tooLong ? '已超过限制 · ' : ''}
          {size} / {maxTextBytes} 字节
        </p>
        <button type="submit" disabled={!size || tooLong} title="⌘ / Ctrl + Enter">
          发送到设备
        </button>
      </form>
    </dialog>
  )
}
