import { app, type BrowserWindow, type MessagePortMain } from 'electron'
import { createServer, type Socket } from 'node:net'
import { randomInt, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { groupControls } from './group'
import { castDiagnostics, lowerSize, type CastFallback } from './diagnostics'
import { castCapture } from './capture'
import { heldInputs } from './actions'
import { syncClipboard } from './clipboard'
import type { client } from '../client'
import {
  castStartupMs,
  isManualPaste,
  server,
  serverArgs,
  type CastSettings,
  type CastCapabilities
} from '../../../shared/screencast'

type Adb = ReturnType<typeof client>
type StopCause = 'local' | 'server' | 'connection' | 'firstFrame'
const jar = () => join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'build/scrcpy-server.jar')

export type ResolveCast = () => Promise<{ adb: Adb; sessionId?: number }>
export function connect(
  resolve: ResolveCast,
  port: MessagePortMain,
  settings: CastSettings,
  win: BrowserWindow,
  group: ReturnType<typeof groupControls>,
  name: string,
  fallback: CastFallback
) {
  let adb: Adb
  let clipboard: ReturnType<typeof syncClipboard> | undefined
  let audio: Socket | undefined
  let audioPending = 0
  let useAudio = !fallback.disableAudio && (settings.audio || settings.recordAudio)
  const capabilities: CastCapabilities = {
    reducedSize: fallback.size,
    viewOnly: settings.viewOnly || !!fallback.viewOnly
  }
  const report = () => port.postMessage({ capabilities })
  let probe: NodeJS.Timeout | undefined
  // Only an explicit disable marker or socket closure is terminal. Quiet sources may resume.
  function audioState(state: 'ready' | 'stalled' | 'unavailable') {
    if (stopped || capabilities.recordingAudio === 'unavailable') return
    if (state === 'ready') probe?.refresh()
    if (state === 'unavailable') {
      clearTimeout(probe)
      port.postMessage({ audioEnd: true })
    }
    if (!settings.recordAudio || capabilities.recordingAudio === state) return
    capabilities.recordingAudio = state
    report()
  }
  const capture = castCapture(
    settings.recordAudioOffsetMs,
    () => {
      // RESET_VIDEO requests a fresh configuration and keyframe, even on a static display.
      if (!stopped && control?.writable) control.write(Uint8Array.of(17))
    },
    audioState
  )
  const id = randomInt(1, 0x80000000).toString(16).padStart(8, '0')
  const remote = 'localabstract:scrcpy_' + id
  const path = '/data/local/tmp/hitools-cast-' + randomUUID() + '.jar'
  let command: ReturnType<Adb['streamFile']> | undefined
  let video: Socket | undefined
  let control: Socket | undefined
  let peer: ReturnType<typeof group.join> | undefined
  let videoFocused = true
  let receivedFrame = false
  const held = heldInputs()
  let stopped = false
  function write(bytes: Uint8Array) {
    if (stopped || !receivedFrame || capabilities.viewOnly || !control?.writable) return
    if (control.writableLength > 65536) return stop('设备未响应控制指令')
    held.track(bytes)
    control.write(bytes)
  }
  let mapped = false
  let pushed = false
  let pending = 0
  let restoreDisplay: Uint8Array | undefined
  let sentReleases = false
  const log = castDiagnostics()
  let closing: NodeJS.Timeout | undefined
  let startup = setTimeout(() => stop('投屏准备超时，请检查 ADB 连接'), castStartupMs.prepare)

  // Let adb drain both log streams and settle command.finished first. Bound
  // the wait in case the encoder (or its transport) never exits.
  function socketClosed() {
    if (stopped) return
    closing = setTimeout(() => stop(log.text || '设备已停止投屏', 'server'), 750)
    stopTraffic()
    port.postMessage('disconnected')
  }
  // scrcpy 3.3.4 connects video, optional audio, then control.
  const listener = createServer((socket) => {
    if (stopped || control || !command) return socket.destroy()
    socket.setNoDelay()
    if (video && useAudio && !audio) {
      audio = socket
      if (settings.recordAudio) probe = setTimeout(() => audioState('stalled'), 4000)
      socket.on('data', (chunk: Buffer) => {
        if (stopped) return
        if (settings.recordAudio) capture.audio(chunk)
        if (!settings.audio) return
        port.postMessage({ audio: new Uint8Array(chunk) })
        if (++audioPending >= 8) socket.pause()
      })
      socket.on('error', () => socket.destroy())
      socket.on('close', () => {
        capture.audioEnd()
      })
      return
    }
    socket.on('end', socketClosed)
    socket.on('error', socketClosed)
    socket.on('close', socketClosed)
    if (!video) {
      video = socket
      socket.on('data', (chunk: Buffer) => {
        if (stopped) return
        capture.video(chunk)
        port.postMessage(new Uint8Array(chunk))
        // Bound unconsumed messages while Chromium is busy.
        if (++pending >= 8) socket.pause()
      })
    } else {
      control = socket
      if (settings.clipboard && !capabilities.viewOnly) {
        // Keep the device message parser aligned, but do not sync the host clipboard before the first frame.
        socket.on('data', (chunk: Buffer) => {
          if (!stopped && !capabilities.viewOnly) port.postMessage({ device: new Uint8Array(chunk) })
        })
      } else socket.resume()
      listener.close()
      clearTimeout(startup)
      startup = setTimeout(() => stop('未收到画面，请检查设备并重试', 'firstFrame'), castStartupMs.firstFrame)
      port.postMessage('connected')
      void removeReverse()
    }
  })
  listener.on('error', () => stop('无法监听本地投屏端口'))
  async function removeReverse() {
    if (!mapped) return
    mapped = false
    await adb.text(['reverse', '--remove', remote], 3000).catch(() => {})
  }
  function releaseControls() {
    const messages: Uint8Array[] = held.release()
    if (restoreDisplay) messages.push(restoreDisplay)
    restoreDisplay = undefined
    return Buffer.concat(messages)
  }
  function disableControls() {
    clipboard?.close()
    clipboard = undefined
    peer?.close()
    peer = undefined
    const final = releaseControls()
    if (final.length && control?.writable) {
      control.write(final)
      sentReleases = true
    }
  }

  // Stop accepting inputs, clipboard changes, new recordings and APK installs
  // at the first disconnect, even while adb is still delivering diagnostics.
  function stopTraffic() {
    if (stopped) return
    stopped = true
    clearTimeout(startup)
    clearTimeout(probe)
    listener.close()
    capture.end()
    disableControls()
    void removeReverse()
  }

  function reportFailure(error: string, cause: StopCause) {
    // A timeout alone cannot attribute a failure to audio.
    const audioFailed = cause === 'server' ? log.audio : cause !== 'local' && log.fatalAudio
    if (useAudio && audioFailed && !fallback.disableAudio) {
      fallback.disableAudio = true
      port.postMessage({ retry: true })
    } else if (cause !== 'local' && !receivedFrame && log.video) {
      const next = lowerSize(fallback.size ?? settings.size)
      if (next) fallback.size = next
      port.postMessage({
        error: next
          ? '视频编码失败，正在尝试 ' + next + ' 档'
          : '设备无法按最低画质编码，请检查设备或更换编码设置',
        retry: !!next,
        pause: !next
      })
    } else if (cause !== 'local' && command && !receivedFrame && !adb.supportsStdin()) {
      port.postMessage({
        error: '旧版 Android 投屏服务未能输出首帧，可能存在系统兼容性问题。请检查设备后重试。',
        pause: true
      })
    } else port.postMessage({ error })
  }
  function stop(error?: string, cause: StopCause = 'local') {
    if (stopped && !closing) return
    stopTraffic()
    clearTimeout(closing)
    closing = undefined
    log.finish()
    if (log.input) fallback.viewOnly = true
    if (error) reportFailure(error, cause)
    port.close()
    const finish = () => {
      video?.destroy()
      audio?.destroy()
      control?.destroy()
      command?.proc.kill()
    }
    // Flush releases and display restoration before tearing down the tunnel.
    if (sentReleases && control?.writable) {
      control.end()
      setTimeout(finish, 250).unref()
    } else finish()
    if (pushed) void adb.mutationShell('rm -f ' + path).catch(() => {})
  }

  async function launch(tcp: string) {
    adb = (await resolve()).adb
    if (stopped) return
    const sdk = Number(await adb.shell('getprop ro.build.version.sdk', 2000).catch(() => ''))
    if (stopped) return
    if (Number.isInteger(sdk) && sdk > 0) {
      capabilities.sdk = sdk
      if (sdk < 30) useAudio = false
    }
    if (settings.recordAudio) capabilities.recordingAudio = useAudio ? 'checking' : 'unavailable'
    if (settings.audio && !useAudio) port.postMessage({ audioEnd: true })
    report()
    const args = serverArgs({
      ...settings,
      size: fallback.size ?? settings.size,
      audio: useAudio && settings.audio,
      recordAudio: useAudio && settings.recordAudio
    })
    await adb.text(['push', jar(), path])
    pushed = true
    if (stopped) return void adb.mutationShell('rm -f ' + path).catch(() => {})
    await adb.verifyTarget()
    if (stopped) return
    await adb.text(['reverse', '--no-rebind', remote, tcp])
    mapped = true
    if (stopped) return removeReverse()
    const line = [
      'CLASSPATH=' + path,
      'app_process / com.genymobile.scrcpy.Server',
      server.version,
      'scid=' + id,
      'audio=' + useAudio,
      'downsize_on_error=true',
      'clipboard_autosync=' + (settings.clipboard && !capabilities.viewOnly),
      'power_on=false',
      'video_codec=h264',
      'log_level=warn',
      ...args
    ].join(' ')
    command = adb.streamFile(adb.deviceGuard() + line)
    clearTimeout(startup)
    startup = setTimeout(() => stop('连接超时，请检查设备是否已解锁', 'connection'), castStartupMs.connection)
    for (const stream of ['stdout', 'stderr'] as const) {
      command.proc[stream].setEncoding('utf8').on('data', (chunk: string) => {
        if (stopped && !closing) return
        log.append(chunk, stream)
        if (stopped || capabilities.viewOnly || !log.input) return
        fallback.viewOnly = true
        capabilities.viewOnly = true
        disableControls()
        report()
      })
    }
    command.finished.then(
      () => stop(log.text || '投屏服务已退出', 'server'),
      (e) => stop(log.text || e.message, 'server')
    )
  }
  port.on('message', ({ data }) => {
    if (stopped) return
    if (typeof data?.videoFocused === 'boolean') {
      if (videoFocused === data.videoFocused) return
      videoFocused = data.videoFocused
      clipboard?.focusChanged()
    } else if (data?.dimensions) {
      const { width, height } = data.dimensions
      if (!control || ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 65535)) return
      if (!receivedFrame) {
        clearTimeout(startup)
        receivedFrame = true
        if (!capabilities.viewOnly) {
          peer = group.join(name, write, (tools) => port.postMessage({ tools }))
          if (settings.clipboard) clipboard = syncClipboard(port, win, () => videoFocused)
        }
      }
      peer?.resize(width, height)
    } else if (data?.command) peer?.command(data.command)
    else if (data === 'ack') {
      if (pending > 0 && --pending === 4) video?.resume()
    } else if (data === 'audioAck') {
      if (audioPending > 0 && --audioPending === 4) audio?.resume()
    } else if (capabilities.viewOnly) return
    else if (!receivedFrame) {
      // Only an explicit KEYCODE_WAKEUP (224) tap, never a power toggle.
      if (data === 'wake' && control?.writable) {
        const tap = Buffer.alloc(28)
        tap[5] = tap[19] = 224
        tap[15] = 1
        control.write(tap)
      }
    } else if (data?.display instanceof Uint8Array && data.display.length === 2 && control) {
      restoreDisplay =
        data.restore instanceof Uint8Array && data.restore.length === 2 ? data.restore : undefined
      control.write(data.display)
    } else if (data?.manual instanceof Uint8Array && isManualPaste(data.manual)) {
      if (peer?.input(data.manual)) write(data.manual)
    } else if (data === 'paste') clipboard?.paste()
    else if (typeof data?.clipboard === 'string') clipboard?.receive(data.clipboard)
    else if (data instanceof Uint8Array && data.byteLength <= (settings.clipboard ? 60100 : 512) && control) {
      if (peer?.input(data)) write(data)
    }
  })
  port.on('close', () => stop())
  port.start()
  listener.listen(0, '127.0.0.1', () => {
    const address = listener.address()
    if (stopped) return listener.close()
    if (!address || typeof address === 'string') return stop('无法建立投屏连接')
    void launch('tcp:' + address.port).catch((e) => stop(e.message))
  })
  return Object.assign(stop, {
    stopped: () => stopped,
    capture(...args: Parameters<typeof capture.start>) {
      if (stopped || !control?.writable || !receivedFrame || !adb.isCurrent()) throw Error('投屏连接已变化')
      if (args[2] !== false && capabilities.recordingAudio !== 'ready')
        throw Error('设备声音尚未就绪，请稍后重试或使用无声录屏')
      return capture.start(...args)
    },
    device() {
      if (stopped || !control?.writable || !receivedFrame || !adb.isCurrent())
        throw Error('投屏连接已变化，请重新拖入 APK')
      return adb
    },
    actions() {
      if (stopped || !peer) throw Error('投屏连接已失效')
      return peer
    }
  })
}
