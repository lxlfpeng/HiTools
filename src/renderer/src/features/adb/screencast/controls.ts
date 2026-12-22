import {
  type AndroidKeyEventMeta,
  AndroidKeyCode,
  AndroidMotionEventAction as Motion,
  type ScrcpyControlMessageSerializer
} from '@yume-chan/scrcpy'
import { position } from '../../../../../shared/screencast'

export function bindControls(
  video: HTMLVideoElement,
  writer: ScrcpyControlMessageSerializer,
  send: (bytes: Uint8Array) => void,
  paste?: () => void
) {
  const events = new AbortController()
  const { signal } = events
  const pressed = new Set<AndroidKeyCode>()
  const key = (keyCode: AndroidKeyCode, action: 0 | 1, metaState = 0, repeat = 0) =>
    send(writer.injectKeyCode({ keyCode, action, metaState: metaState as AndroidKeyEventMeta, repeat }))
  function tap(code: AndroidKeyCode) {
    video.focus()
    key(code, 0)
    key(code, 1)
  }
  function keyboard(e: KeyboardEvent) {
    if (paste && (e.metaKey || e.ctrlKey) && e.code === 'KeyV') {
      e.preventDefault()
      if (e.type === 'keydown' && !e.repeat) paste()
      return
    }
    if (e.metaKey || e.isComposing) return
    const code =
      e.code === 'Escape' ? AndroidKeyCode.AndroidBack : AndroidKeyCode[e.code as keyof typeof AndroidKeyCode]
    if (!code) return
    e.preventDefault()
    const down = e.type === 'keydown'
    if (down) pressed.add(code)
    else if (!pressed.delete(code)) return
    key(
      code,
      down ? 0 : 1,
      (e.shiftKey ? 1 : 0) | (e.altKey ? 2 : 0) | (e.ctrlKey ? 4096 : 0),
      e.repeat ? 1 : 0
    )
  }
  video.addEventListener('keydown', keyboard, { signal })
  video.addEventListener('keyup', keyboard, { signal })
  const point = (e: MouseEvent, drag = false) =>
    position(video.getBoundingClientRect(), video.videoWidth, video.videoHeight, e.clientX, e.clientY, drag)
  let active: number | undefined
  let last: ReturnType<typeof point> = null
  function touch(action: Motion) {
    if (!last || active === undefined) return
    const up = action === Motion.Up
    send(
      writer.injectTouch({
        ...last,
        action,
        pointerId: BigInt(active),
        pressure: up ? 0 : 1,
        buttons: up ? 0 : 1,
        actionButton: action === Motion.Move ? 0 : 1
      })
    )
    if (up) active = undefined
  }
  video.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
  video.addEventListener(
    'pointerdown',
    (e) => {
      if (active !== undefined) return
      last = point(e)
      if (!last) return
      e.preventDefault()
      video.focus()
      if (e.button === 2) return tap(AndroidKeyCode.AndroidBack)
      if (e.button === 1) return tap(AndroidKeyCode.AndroidHome)
      if (e.button !== 0) return
      active = e.pointerId
      video.setPointerCapture(active)
      touch(Motion.Down)
    },
    { signal }
  )
  video.addEventListener(
    'pointermove',
    (e) => {
      if (active !== e.pointerId) return
      last = point(e, true) ?? last
      touch(Motion.Move)
    },
    { signal }
  )
  function release(e: PointerEvent) {
    if (active !== e.pointerId) return
    if (e.type === 'pointerup') last = point(e, true) ?? last
    touch(Motion.Up)
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    video.addEventListener(name, release, { signal })
  video.addEventListener(
    'blur',
    () => {
      touch(Motion.Up)
      for (const code of pressed) key(code, 1)
      pressed.clear()
    },
    { signal }
  )
  video.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const coords = point(e)
      if (!coords) return
      const unit = e.deltaMode === 0 ? 100 : 1
      const bytes = writer.injectScroll({
        ...coords,
        scrollX: -e.deltaX / unit,
        scrollY: -e.deltaY / unit,
        buttons: 0
      })
      if (bytes) send(bytes)
    },
    { signal, passive: false }
  )
  return { tap, dispose: () => events.abort() }
}
