type Renderer = {
  setSize(width: number, height: number): void
  draw(frame: VideoFrame): Promise<void>
}

// The decoder may deliver a burst within one display refresh and closes each
// frame as soon as draw returns. Hold cheap references, never copy pixel data.
export function pacedPreview(
  renderer: Renderer,
  fail: (error: unknown) => void,
  schedule = requestAnimationFrame,
  cancel = cancelAnimationFrame
) {
  const frames: VideoFrame[] = []
  let width = 0,
    height = 0
  let pending: number | undefined
  let first = true
  let writing = false,
    closed = false

  function clear() {
    if (pending !== undefined) cancel(pending)
    pending = undefined
    for (const frame of frames.splice(0)) frame.close()
  }

  function dispose() {
    closed = true
    clear()
  }

  function request() {
    if (!closed && !writing && pending === undefined && frames.length) pending = schedule(present)
  }

  async function present() {
    pending = undefined
    const frame = frames.shift()
    if (!frame) return
    writing = true
    try {
      await renderer.draw(frame)
    } catch (error) {
      if (!closed) {
        dispose()
        fail(error)
      }
    } finally {
      frame.close()
      writing = false
      request()
    }
  }

  return {
    setSize(w: number, h: number) {
      if (closed || (width === w && height === h)) return
      clear()
      width = w
      height = h
      renderer.setSize(w, h)
    },
    draw(frame: VideoFrame) {
      if (closed) return
      // Keep latency bounded when the window is occluded or rendering stalls.
      if (frames.length === 3) frames.shift()!.close()
      frames.push(frame.clone())
      // Startup depends on video.resize even when the window has no animation ticks.
      if (first) {
        first = false
        void present()
      } else request()
    },
    dispose
  }
}
