import { open } from 'node:fs/promises'

// Inspect the boxes emitted by MediaMuxer and fragmented MP4 writers. Skip
// media payloads by offset, keeping memory and the number of reads bounded.
export async function validateRecording(path: string, size: number, castAudio?: boolean) {
  const file = await open(path, 'r')
  const invalid = () => Error('录屏文件不完整，请重新录制')
  let remaining = 4096
  async function read(offset: number, length: number) {
    const data = Buffer.alloc(length)
    if ((await file.read(data, 0, length, offset)).bytesRead !== length) throw invalid()
    return data
  }
  async function boxes(start: number, end: number) {
    const result = []
    while (start < end) {
      if (--remaining < 0 || end - start < 8) throw invalid()
      const header = await read(start, 8)
      const type = header.toString('latin1', 4, 8)
      let length = header.readUInt32BE() || end - start
      const headerSize = length === 1 ? 16 : 8
      if (length === 1) length = Number((await read(start + 8, 8)).readBigUInt64BE())
      if (length < headerSize || length > end - start) throw invalid()
      result.push({ type, start: start + headerSize, end: start + length })
      start += length
    }
    return result
  }
  try {
    const top = await boxes(0, size)
    const movie = top.find((b) => b.type === 'moov')
    const mediaData = top.find((b) => b.type === 'mdat')
    if (
      top[0]?.type !== 'ftyp' ||
      top[0].end - top[0].start < 8 ||
      !movie ||
      !mediaData ||
      mediaData.end - mediaData.start < 5
    )
      throw invalid()
    // Only the standalone Android recorder guarantees a NAL at the start of mdat.
    // The desktop muxer may reserve padding or begin with an AAC sample.
    if (castAudio === undefined) {
      const first = await read(mediaData.start, 5)
      const length = first.readUInt32BE()
      if (!length || length > mediaData.end - mediaData.start - 4 || first[4] & 0x80 || !(first[4] & 31))
        throw invalid()
    }
    const handlers = new Set<string>()
    for (const track of await boxes(movie.start, movie.end)) {
      if (track.type !== 'trak') continue
      const media = (await boxes(track.start, track.end)).find((b) => b.type === 'mdia')
      if (!media) continue
      const items = await boxes(media.start, media.end)
      const handler = items.find((b) => b.type === 'hdlr')
      if (handler && handler.end - handler.start >= 12 && items.some((b) => b.type === 'minf'))
        handlers.add((await read(handler.start + 8, 4)).toString('latin1'))
    }
    if (!handlers.has('vide') || (castAudio !== undefined && handlers.has('soun') !== castAudio))
      throw invalid()
  } finally {
    await file.close()
  }
}
