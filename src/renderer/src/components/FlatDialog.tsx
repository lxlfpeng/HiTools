import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useApp } from '../store'
interface Props {
  title: string
  children: ReactNode
  onCancel: () => void
  onOk?: () => void
  okDisabled?: boolean
  okLabel?: string
  width?: number
  alert?: boolean
}
export function FlatDialog({
  title,
  children,
  onCancel,
  onOk,
  okDisabled,
  okLabel = '确定',
  width = 380,
  alert
}: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const input = dialog.querySelector('input')
    if (input) {
      input.focus()
      input.select()
    } else dialog.querySelector<HTMLButtonElement>('.flat-ok')?.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="flat-dialog"
      style={{ width }}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onCancel()
      }}
    >
      <header>
        <strong>{title}</strong>
        <button aria-label="关闭" onClick={onCancel}>
          <X size={15} />
        </button>
      </header>
      <div className="flat-content">{children}</div>
      {(alert || onOk) && (
        <div className="flat-buttons">
          <button className="flat-ok" disabled={okDisabled} onClick={onOk ?? onCancel}>
            {okLabel}
          </button>
          {onOk && <button onClick={onCancel}>取消</button>}
        </div>
      )}
    </dialog>
  )
}
export function alertUser(title: string, description: string) {
  useApp.setState({ notice: { title, description } })
}
export function Notice() {
  const notice = useApp((s) => s.notice)
  return (
    notice && (
      <FlatDialog title={notice.title} alert onCancel={() => useApp.setState({ notice: undefined })}>
        <div className="flat-description">{notice.description}</div>
      </FlatDialog>
    )
  )
}
