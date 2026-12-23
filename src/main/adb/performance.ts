import { metrics, metricsCommand, packageId, quote } from './protocol.ts'

type Shell = (command: string, timeout?: number) => Promise<string>

// SurfaceFlinger reports either bare names or RequestedLayerState entries.
// Keep only layers of the foreground package and drop non-rendering containers.
export function frameLayers(list: string, pkg: string) {
  const layers = new Set<string>()
  const packageName = new RegExp('(?:^|[^\\w.])' + pkg.replaceAll('.', '\\.') + '(?![\\w.])')
  for (const line of list.split(/\r?\n/)) {
    let layer = line.trim()
    if (!packageName.test(layer) || /ActivityRecord|Background for SurfaceView|Bounds for -/.test(layer))
      continue
    if (layer.startsWith('RequestedLayerState{')) {
      layer = layer
        .slice('RequestedLayerState{'.length)
        .split(/\s+(?:parentId|relativeParentId|mirrorId|z|layerStack)=/)[0]
        .replace(/}$/, '')
    }
    if (layer && layer.length <= 1024 && !layer.includes('\0')) layers.add(layer)
    if (layers.size >= 16) break
  }
  return [...layers]
}

export function layerFrames(dump: string, layers: string[]) {
  const samples = []
  for (const [index, block] of dump.split('__LAYER__').entries()) {
    const times: number[] = []
    for (const line of block.split(/\r?\n/)) {
      const match = line.trim().match(/^\d+\s+(\d+)\s+\d+$/)
      if (!match || match[1] === '9223372036854775807') continue
      const time = Number(match[1])
      if (time > (times.at(-1) ?? 0)) times.push(time)
    }
    if (times.length && layers[index]) samples.push({ name: layers[index], times })
  }
  return samples.length ? samples : undefined
}

export async function readPerformance(
  shell: Shell,
  commandText = metricsCommand,
  frames = true,
  displayProbe?: { retry: number }
) {
  if (!frames) return metrics(await shell(commandText))
  const [data, display] = await Promise.all([
    shell(commandText).then(metrics),
    displayProbe && performance.now() < displayProbe.retry
      ? undefined
      : shell('dumpsys SurfaceFlinger 2>/dev/null | grep -oE "flips=[0-9]+" | head -1', 3000)
          .then((value) => ({ flips: value.match(/flips=(\d+)/)?.[1], time: performance.now() }))
          .catch(() => undefined)
  ])
  if (display?.flips !== undefined) {
    data.flips = Number(display.flips)
    data.flipTime = display.time
    return data
  }
  // Unsupported flip counters otherwise require a full SurfaceFlinger dump every second.
  if (displayProbe && performance.now() >= displayProbe.retry) displayProbe.retry = performance.now() + 30000
  const pkg = data.foreground
  if (!packageId.test(pkg)) return data
  const list = await shell('dumpsys SurfaceFlinger --list', 3000).catch(() => '')
  const layers = frameLayers(list, pkg)
  if (layers.length) {
    const command = layers
      .map((layer) => 'dumpsys SurfaceFlinger --latency ' + quote(layer))
      .join('; echo __LAYER__; ')
    data.layerFrames = layerFrames(await shell(command, 3000).catch(() => ''), layers)
  }
  // Keep the previous gfxinfo estimate on devices that hide both SurfaceFlinger sources.
  if (!data.layerFrames) {
    const gfx = await shell('dumpsys gfxinfo ' + pkg + ' | grep "Total frames rendered"', 3000).catch(
      () => ''
    )
    const frame = gfx.match(/Total frames rendered:\s*(\d+)/)
    if (frame) data.frames = +frame[1]
  }
  return data
}
