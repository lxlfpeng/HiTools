import { incidents, parseLogs } from './log'

self.onmessage = async ({ data: file }: { data: File }) => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    const rows = parseLogs(text)
    // Transfer in bounded messages so a large structured clone doesn't block the UI.
    for (let i = 0; i < rows.length; i += 2000) self.postMessage({ rows: rows.slice(i, i + 2000) })
    const groups = incidents(rows).map(({ rows, kind, target }) => ({
      kind,
      target,
      ids: rows.map((r) => r.id)
    }))
    self.postMessage({ groups })
  } catch (e) {
    self.postMessage({
      error: e instanceof TypeError ? '请导入 UTF-8 文本日志' : String(e).replace(/^Error: /, '')
    })
  }
}
