import { clipboard, type BrowserWindow, type MessagePortMain } from 'electron'
import { createHash } from 'node:crypto'

// Keep only a digest between polls. Text received from one phone should never
// be automatically forwarded when focus moves to another phone.
let deviceCopy: { key: string; pending: boolean } | undefined
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

export function syncClipboard(port: MessagePortMain, win: BrowserWindow, videoFocused: () => boolean) {
  let closed = false
  let last: string | undefined
  let reading = false
  let generation = 0
  const active = () => !closed && !win.isDestroyed() && win.isFocused() && videoFocused()
  // A clipboard read can finish after a blur and a subsequent refocus.
  function reset() {
    generation++
    reading = false
    last = undefined
  }
  function focusChanged() {
    reset()
    void read()
  }
  async function read(paste = false) {
    if (!active()) return reset()
    if (!paste && (reading || deviceCopy?.pending)) return
    const request = ++generation
    reading = true
    try {
      const text = await clipboard.readText()
      if (request !== generation) return
      if (!active()) return reset()
      const key = text && Buffer.byteLength(text) <= 60000 ? digest(text) : ''
      // A different clipboard value ends the echo suppression for this device write.
      if (deviceCopy && !deviceCopy.pending && deviceCopy.key !== key) deviceCopy = undefined
      if (key && (paste || (last !== undefined && last !== key && key !== deviceCopy?.key)))
        port.postMessage({ clipboard: text, paste })
      last = key
    } catch {
      if (request === generation && active()) port.postMessage({ notice: '无法读取电脑剪贴板' })
    } finally {
      if (request === generation) reading = false
    }
  }
  win.on('blur', reset)
  win.on('focus', focusChanged)
  const timer = setInterval(() => void read(), 450)
  void read()
  return {
    focusChanged,
    paste: () => void read(true),
    receive(text: string) {
      if (!active() || !text || Buffer.byteLength(text) > 60000) return
      reset()
      last = digest(text)
      const copy = { key: last, pending: true }
      deviceCopy = copy
      void clipboard.writeText(text).then(
        () => {
          copy.pending = false
        },
        () => {
          if (deviceCopy === copy) deviceCopy = undefined
          if (active()) port.postMessage({ notice: '无法写入电脑剪贴板' })
        }
      )
    },
    close() {
      closed = true
      win.off('blur', reset)
      win.off('focus', focusChanged)
      clearInterval(timer)
    }
  }
}
