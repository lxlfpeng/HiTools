import type { InstalledApp } from '../../../../shared/adb'

export async function readInstalled(
  source: InstalledApp,
  signal: AbortSignal,
  progress: (stage: string) => void
) {
  signal.throwIfAborted()
  const id = crypto.randomUUID()
  const adb = window.desktop.adb
  const cancel = () => adb.cancelApk(id)
  signal.addEventListener('abort', cancel, { once: true })
  const unsubscribe = adb.onApkProgress((key, text) => {
    if (key === id && !signal.aborted) progress(text)
  })
  try {
    const parts: Blob[] = []
    let done = 0
    while (true) {
      const chunk = await adb.readApk(id, done ? undefined : source)
      signal.throwIfAborted()
      parts.push(new Blob([chunk.bytes]))
      done += chunk.bytes.byteLength
      if (done === chunk.size) return new File(parts, chunk.name)
      progress('正在读取安装包… ' + Math.floor((done / chunk.size) * 100) + '%')
    }
  } catch (e) {
    cancel()
    throw e
  } finally {
    signal.removeEventListener('abort', cancel)
    unsubscribe()
  }
}
