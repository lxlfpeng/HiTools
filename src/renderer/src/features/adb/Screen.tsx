import { useEffect, useRef, useState } from 'react'
import { Copy, Download, Maximize, RefreshCw, RotateCcw, RotateCw, Save, ZoomIn, ZoomOut } from 'lucide-react'
import fileSize from 'licia/fileSize'
import LunaImageViewer from 'luna-image-viewer/react'
import type ImageViewer from 'luna-image-viewer'
import 'luna-image-viewer/css'
import { bridge, reason, useAdbTheme, useDevice } from './common'
import { Inspector } from './Inspector'
import { type Hierarchy, parseHierarchy } from './layoutTree'
import './screen.scss'

type Snapshot = {
  image: HTMLImageElement
  size: number
  historyUrl?: string
  hierarchy?: Hierarchy
  elapsed?: number
  captured?: number
  dpi?: number
}

function exportImage({ image }: Snapshot, viewer: ImageViewer | null) {
  const element = viewer?.container.querySelector<HTMLElement>('.luna-image-viewer-image')
  const angle = Number(element?.style.transform.match(/rotate\((-?\d+)deg\)/)?.[1] || 0)
  if (angle % 360 === 0) return image.src
  const { naturalWidth: w, naturalHeight: h } = image
  const output = document.createElement('canvas')
  output.width = angle % 180 ? h : w
  output.height = angle % 180 ? w : h
  const c = output.getContext('2d')!
  c.translate(output.width / 2, output.height / 2)
  c.rotate((angle * Math.PI) / 180)
  c.drawImage(image, -w / 2, -h / 2)
  return output.toDataURL()
}

export function Layout() {
  return <Screen layout />
}

export function Screen({ layout = false }: { layout?: boolean }) {
  const s = useDevice()
  const { serial, revision } = s
  const theme = useAdbTheme()
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [reading, setReading] = useState(true)
  const [timed, setTimed] = useState(false)
  const [error, fail] = useState('')
  const automatic = useRef<Snapshot | undefined>(undefined)
  const viewer = useRef<ImageViewer | null>(null)
  useEffect(() => {
    let closed = false
    const previous = automatic.current
    automatic.current = undefined
    setTimed(!!previous)
    setReading(true)
    fail('')
    const start = performance.now()
    async function capture(retry = true): Promise<void> {
      const result = await bridge.run(serial, 'screenshot', layout ? 'layout' : 'history')
      if (closed) return
      const image = new Image()
      image.alt = '设备截图'
      image.src = result.image
      await image.decode()
      if (closed) return
      const raw = result.image.split(',')[1]
      const size = (raw.length * 3) / 4 - (raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0)
      // A timed refresh swaps the screenshot and tree together, without flashing a loading tree.
      const frame = { image, size, historyUrl: result.historyUrl, dpi: result.display?.dpi }
      if (!previous) setSnapshot(frame)
      if (!layout) return
      try {
        const xml = await bridge.run(serial, 'layout')
        if (closed) return
        const hierarchy = previous?.hierarchy?.xml === xml ? previous.hierarchy : parseHierarchy(xml)
        const display = result.display
        const rotation = hierarchy.root.getAttribute('rotation')
        const width = image.naturalWidth
        const height = image.naturalHeight
        // A dialog or split-screen root may legitimately be smaller than the display.
        const mismatch =
          (display?.rotation != null && rotation != null && Number(rotation) !== display.rotation) ||
          (display?.width != null && display.width !== width) ||
          (display?.height != null && display.height !== height) ||
          Array.from(hierarchy.root.children).some((node) => {
            // Scrolling children can extend past the viewport and are clipped by the canvas.
            const b = hierarchy.boxes.get(node)
            return b && (b.width > width || b.height > height)
          })
        if (mismatch) {
          if (retry) return capture(false)
          throw Error('屏幕方向或尺寸已变化，请在画面稳定后刷新。')
        }
        setSnapshot({
          ...frame,
          hierarchy,
          elapsed: Math.round(performance.now() - start),
          captured: Date.now()
        })
      } catch (e) {
        if (!closed) {
          if (previous) setSnapshot(frame)
          fail('截图已更新。' + reason(e))
        }
      }
    }
    void capture()
      .catch((e) => {
        if (!closed) fail('截图未更新。' + reason(e))
      })
      .finally(() => {
        if (!closed) setReading(false)
      })
    return () => {
      closed = true
    }
  }, [serial, layout, revision])
  useEffect(() => {
    if (!layout || !s.active) return
    function key(e: KeyboardEvent) {
      if (
        e.key !== 'F5' ||
        e.defaultPrevented ||
        document.querySelector('dialog[open],[role=dialog],.flat-overlay')
      )
        return
      e.preventDefault()
      if (!reading && !s.busy && !e.repeat) s.refresh()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [layout, reading, s])
  const locked = !snapshot || reading || s.busy
  const refresh = (
    <button title={layout ? '刷新布局' : '重新截图'} disabled={reading || s.busy} onClick={s.refresh}>
      <RefreshCw />
    </button>
  )
  const actions = (
    <>
      <button
        title={layout ? '保存截图' : '保存'}
        disabled={locked}
        onClick={() =>
          snapshot && s.run('savePng', exportImage(snapshot, viewer.current), snapshot.historyUrl)
        }
      >
        <Download />
      </button>
      <button
        title="复制截图"
        disabled={locked}
        onClick={() => snapshot && s.run('copyPng', exportImage(snapshot, viewer.current))}
      >
        <Copy />
      </button>
    </>
  )
  const tools = (
    <>
      <button disabled={locked} title="向左旋转" onClick={() => viewer.current?.rotate(-90)}>
        <RotateCcw />
      </button>
      <button disabled={locked} title="向右旋转" onClick={() => viewer.current?.rotate(90)}>
        <RotateCw />
      </button>
      <button disabled={locked} title="放大" onClick={() => viewer.current?.zoom(0.1)}>
        <ZoomIn />
      </button>
      <button disabled={locked} title="缩小" onClick={() => viewer.current?.zoom(-0.1)}>
        <ZoomOut />
      </button>
      <button disabled={locked} title="实际大小" onClick={() => viewer.current?.zoomTo(1)}>
        1:1
      </button>
      <button disabled={locked} title="重置" onClick={() => viewer.current?.reset()}>
        <Maximize />
      </button>
    </>
  )
  const dimensions = snapshot && snapshot.image.naturalWidth + '×' + snapshot.image.naturalHeight
  // Inspector already displays tree errors. Keep screenshot action feedback independent.
  const treeOnly = layout && snapshot && !snapshot.hierarchy
  const captureMessage = treeOnly
    ? ''
    : error || (reading && !timed ? (layout ? '正在读取布局…' : '正在截取屏幕…') : '')
  const message = s.error || s.message || captureMessage
  const hierarchy = snapshot?.hierarchy
  return (
    <div className="device-panel device-capture">
      {layout && snapshot ? (
        <Inspector
          device={s}
          reading={reading}
          autoRefresh={() => {
            automatic.current = snapshot
            s.refresh()
          }}
          dpi={snapshot.dpi}
          elapsed={snapshot.elapsed}
          captured={snapshot.captured}
          image={snapshot.image}
          hierarchy={hierarchy}
          treeStatus={error || '正在读取组件树…'}
          theme={theme}
          viewer={viewer}
          leading={
            <>
              {refresh}
              <button
                disabled={locked || !hierarchy}
                title="保存 XML"
                onClick={() =>
                  hierarchy &&
                  s.perform(async () =>
                    (await window.desktop.saveText(hierarchy.xml, 'window_hierarchy.xml')) ? 'XML 已保存' : ''
                  )
                }
              >
                <Save />
              </button>
              <button
                disabled={locked || !hierarchy}
                title="复制 XML"
                onClick={() =>
                  hierarchy &&
                  s.perform(async () => {
                    await window.desktop.copyText(hierarchy.xml)
                    return 'XML 已复制'
                  })
                }
              >
                <Copy />
              </button>
            </>
          }
          imageTools={
            <>
              {tools}
              <i />
              {actions}
            </>
          }
          dimensions={dimensions}
        />
      ) : layout ? (
        <div className="device-toolbar">{refresh}</div>
      ) : (
        <>
          <div className="device-toolbar">
            {refresh}
            <i />
            {actions}
            <i />
            {tools}
            <span className="spacer" />
            {snapshot && (
              <span className="screen-meta">
                {dimensions} PNG {fileSize(snapshot.size)}B
              </span>
            )}
          </div>
          <div className="capture-view">
            {snapshot && (
              <LunaImageViewer
                theme={theme}
                image={snapshot.image}
                onCreate={(v) => {
                  viewer.current = v
                }}
              />
            )}
          </div>
        </>
      )}
      {message && (
        <span
          role="status"
          key={message}
          className={
            'device-message' + (s.error || (error && !s.message) ? ' error' : reading ? '' : ' toast')
          }
        >
          {message}
        </span>
      )}
    </div>
  )
}
