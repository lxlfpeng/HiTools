// shell -T is needed for stdin, separate stderr or the remote exit status.
// A known LF tells us whether this particular host adb expands LF to CRLF.
// Never guess from the payload: CRLF is also valid binary data.
export const markedShell = (cmd: string) => 'echo; ' + cmd

export async function* shellBytes(
  source: AsyncIterable<Buffer> | Iterable<Buffer>,
  finished?: Promise<void>
) {
  let marker = true
  let translated = false
  let pendingCR = false
  for await (let chunk of source) {
    if (!chunk.length) continue
    if (marker) {
      if (!translated && chunk[0] === 13) {
        translated = true
        chunk = chunk.subarray(1)
        if (!chunk.length) continue
      }
      if (chunk[0] !== 10) throw Error('ADB 二进制传输响应异常')
      marker = false
      chunk = chunk.subarray(1)
    }
    if (!translated) {
      if (chunk.length) yield chunk
      continue
    }
    // Hold one CR across reads. Original CRLF arrives as CR CR LF.
    const bytes = Buffer.allocUnsafe(chunk.length + 1)
    let length = 0
    for (const byte of chunk) {
      if (pendingCR && byte !== 10) bytes[length++] = 13
      pendingCR = byte === 13
      if (!pendingCR) bytes[length++] = byte
    }
    if (length) yield bytes.subarray(0, length)
  }
  if (marker) {
    // If adb failed before starting the shell, preserve its stderr diagnostic.
    await finished
    throw Error('未收到 ADB 二进制传输标记')
  }
  if (pendingCR) yield Buffer.from([13])
}
