// Track Luna's CSS pan, zoom and rotation. Only animate while a transition is running.
export function observeCanvas(host: HTMLElement, canvas: HTMLCanvasElement, draw: () => void) {
  let frame = 0
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update)
  }
  function update() {
    frame = 0
    draw()
    if (canvas.getAnimations().some((animation) => animation.playState === 'running')) schedule()
  }
  const resize = new ResizeObserver(schedule)
  resize.observe(host)
  resize.observe(canvas)
  const changes = new MutationObserver(schedule)
  changes.observe(canvas, { attributes: true, attributeFilter: ['style', 'class'] })
  update()
  return () => {
    resize.disconnect()
    changes.disconnect()
    cancelAnimationFrame(frame)
  }
}
