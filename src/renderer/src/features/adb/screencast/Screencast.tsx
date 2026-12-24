import { useEffect, useRef, useState } from 'react'
import { AndroidKeyCode as Key } from '@yume-chan/scrcpy'
import {
  TextCursorInput,
  Wrench,
  Camera,
  Video,
  MonitorOff,
  Monitor,
  VolumeX,
  AudioLines,
  ClipboardCheck,
  ChevronLeft,
  Circle,
  Square,
  Volume1,
  Volume2,
  Power,
  Pin,
  PinOff,
  Maximize,
  Minimize,
  SlidersHorizontal,
  RotateCw,
  LoaderCircle,
  X
} from 'lucide-react'
import {
  castWatchdogMs,
  choices,
  defaults,
  maxAudioOffsetMs,
  type CastCapabilities,
  type CastSettings,
  type CastTools
} from '../../../../../shared/screencast'
import { paletteProps } from '../../../palettes'
import { useApp } from '../../../store'
import { useAdbTheme } from '../common'
import type { Sound } from './audio'
import { Tools, Overlay, initialLayers, modes } from './Tools'
import { TextInput } from './TextInput'
import { play } from './player'
import './screencast.scss'

const adb = window.desktop.adb
const actions = [
  ['返回', Key.AndroidBack, ChevronLeft],
  ['主页', Key.AndroidHome, Circle],
  ['最近任务', Key.AndroidAppSwitch, Square],
  ['降低音量', Key.VolumeDown, Volume1],
  ['提高音量', Key.VolumeUp, Volume2],
  ['电源', Key.Power, Power]
] as const

function describeOffset(ms: number) {
  if (!ms) return '0 ms'
  return (ms < 0 ? '提前 ' : '延后 ') + Math.abs(ms) + ' ms'
}

export function CastWindow() {
  const theme = useAdbTheme()
  const palette = useApp((state) => state.prefs.palette)
  return (
    <div className="shell cast-shell" {...paletteProps(palette, theme)}>
      <Screencast />
    </div>
  )
}

export function Embedded({ serial, sessionId }: { serial: string; sessionId: number }) {
  const [scope, setScope] = useState('')
  const [error, fail] = useState('')
  const [revision, retry] = useState(0)
  useEffect(() => {
    let active = true
    let token = ''
    fail('')
    void adb.run(serial, 'openEmbedded', String(sessionId)).then(
      (id) => {
        if (!active) return adb.castWindow('close', id)
        token = id
        setScope(id)
      },
      (e) => {
        if (active) fail(e.message.replace(/^.*Error: /, ''))
      }
    )
    return () => {
      active = false
      if (token) adb.castWindow('close', token)
    }
  }, [serial, sessionId, revision])
  if (error)
    return (
      <div className="adb-empty">
        <p>{error}</p>
        <button onClick={() => retry(revision + 1)}>重试</button>
      </div>
    )
  return scope ? <Screencast scope={scope} /> : null
}
export function Screencast({ scope }: { scope?: string } = {}) {
  const [tools, setTools] = useState<CastTools | null>(null)
  const [typing, setTyping] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [openTools, showTools] = useState(false)
  const [layers, setLayers] = useState(initialLayers)
  const [revision, refresh] = useState(0)
  function closeTools() {
    showTools(false)
    video.current?.focus()
  }
  const locked = tools?.mode === 'follow' || tools?.mode === 'play'
  const video = useRef<HTMLVideoElement>(null)
  const player = useRef<ReturnType<typeof play> | null>(null)
  const [settings, apply] = useState<CastSettings | null>(null)
  const [capabilities, detect] = useState<CastCapabilities>({})
  const { viewOnly, recordingAudio, sdk, reducedSize } = capabilities
  const automatic = useRef(false)
  const [recordingWithSound, setRecordingWithSound] = useState(false)
  const oldAudio = !!sdk && sdk < 30
  const fallback = settings?.recordAudio && (recordingAudio === 'unavailable' || recordingAudio === 'stalled')
  const checking = settings?.recordAudio && (!recordingAudio || recordingAudio === 'checking')
  const [dark, dim] = useState(false)
  const [sound, setSound] = useState<Sound>('关闭')
  const [notice, tell] = useState('')
  const [phase, record] = useState<'idle' | 'starting' | 'recording' | 'receiving'>('idle')
  const muted = useRef(false)
  const [remaining, countdown] = useState(0)
  const retries = useRef(0)
  const [auto, setAuto] = useState(true)
  useEffect(() => {
    void adb.castSettings(scope).then(
      ({ pinned, ...settings }) => {
        pin(pinned)
        apply(settings)
      },
      () => apply(defaults)
    )
  }, [scope])
  useEffect(
    () =>
      adb.onRecording((event) => {
        if (scope && (!('id' in event) || scope !== event.id)) return
        if (event.state === 'recording' || event.state === 'receiving') record(event.state)
      }),
    [scope]
  )
  useEffect(() => {
    if (!notice) return
    const handle = setTimeout(() => tell(''), 3600)
    return () => clearTimeout(handle)
  }, [notice])
  async function capture() {
    const el = video.current!
    const canvas = document.createElement('canvas')
    canvas.width = el.videoWidth
    canvas.height = el.videoHeight
    canvas.getContext('2d')!.drawImage(el, 0, 0)
    tell(await adb.castMedia('png', canvas.toDataURL(), scope))
  }
  async function recording() {
    if (phase === 'recording') {
      record('receiving')
      await adb.castMedia('stop', undefined, scope)
      return
    }
    tell('')
    setRecordingWithSound(!!settings?.recordAudio && !fallback)
    record('starting')
    try {
      tell(await adb.castMedia('record', fallback ? 'silent' : undefined, scope))
    } finally {
      record('idle')
    }
  }
  function mediaError(e: Error) {
    tell(e.message.replace(/^.*Error: /, ''))
  }

  const [draft, edit] = useState<CastSettings | null>(null)
  const [full, setFull] = useState(false)
  const [pinned, pin] = useState(false)
  const [connected, connect] = useState(false)
  const [resolution, resize] = useState('')
  const [error, fail] = useState('')
  useEffect(() => adb.onCastFullscreen(setFull), [])
  useEffect(() => {
    if (!settings) return
    setTools(null)
    detect({})
    showTools(false)
    setTyping(false)
    dim(false)
    if (!settings.audio) muted.current = false
    setSound(settings.audio ? '正在连接音频' : '关闭')
    const el = video.current!
    fail('')
    resize('')
    connect(false)
    if (!automatic.current) retries.current = 0
    let stable: ReturnType<typeof setTimeout> | undefined
    // The main process owns first-frame timeout and fallback. Only guard
    // against a failed IPC handoff here.
    const timeout = setTimeout(() => {
      player.current?.dispose()
      connect(false)
      fail('未收到画面，请检查设备并重试')
    }, castWatchdogMs)
    const onResize = () => {
      if (!el.videoWidth || !el.videoHeight) return
      clearTimeout(timeout)
      // A crashing server may briefly render one frame on every attempt.
      stable ??= setTimeout(() => {
        retries.current = 0
      }, 10000)
      resize(el.videoWidth + ' × ' + el.videoHeight)
      player.current?.resize()
      if (!scope) adb.castWindow(el.videoWidth > el.videoHeight ? 'landscape' : 'portrait')
    }
    el.addEventListener('resize', onResize)
    const retry = () => {
      automatic.current = true
      apply({ ...settings })
    }
    const onConnection = (value: boolean) => {
      connect(value)
      if (value) return
      clearTimeout(stable)
      setTools(null)
      showTools(false)
      setTyping(false)
      setDragging(false)
      dim(false)
    }
    let previous: CastCapabilities = {}
    player.current = play(
      el,
      settings,
      (message, pause) => {
        clearTimeout(timeout)
        onConnection(false)
        if (pause) setAuto(false)
        fail(message)
        resize('')
      },
      onConnection,
      (value) => {
        if (value === '已静音') muted.current = true
        if (value === '音频播放中') muted.current = false
        setSound(value)
      },
      tell,
      setTools,
      (value) => {
        detect(value)
        const changed = value.recordingAudio !== previous.recordingAudio
        if (value.viewOnly && !previous.viewOnly) {
          setTools(null)
          showTools(false)
          setTyping(false)
          dim(false)
          if (!settings.viewOnly) tell('设备不允许控制，已切换为仅查看模式')
        }
        if (changed && value.recordingAudio === 'unavailable') tell('设备音频不可用，可直接录制无声视频')
        else if (changed && value.recordingAudio === 'stalled') tell('音频暂时中断，可使用无声录屏')
        else if (changed && previous.recordingAudio === 'stalled' && value.recordingAudio === 'ready')
          tell('音频已恢复，下次可录制声音')
        else if (value.reducedSize && !previous.reducedSize)
          tell('编码器不支持原画质，本次使用 ' + value.reducedSize + ' 档')
        previous = value
      },
      retry,
      muted.current,
      automatic.current,
      scope
    )
    automatic.current = false
    el.focus()
    return () => {
      clearTimeout(timeout)
      clearTimeout(stable)
      el.removeEventListener('resize', onResize)
      player.current?.dispose()
    }
  }, [settings, scope])
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (openTools || typing) return
      if (e.key === 'Escape' && tools && tools.mode !== 'idle' && !draft) {
        e.preventDefault()
        e.stopPropagation()
        player.current?.command({ action: 'stop' })
        return
      }
      if (e.key !== 'Escape' || (!draft && !full)) return
      e.preventDefault()
      e.stopPropagation()
      if (draft) {
        edit(null)
        video.current?.focus()
      } else adb.castWindow('exit')
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [draft, full, tools, openTools, typing])
  useEffect(() => {
    if (!settings || !error || !auto) return
    const wait = Math.min(15000, 2000 * 2 ** retries.current)
    const deadline = performance.now() + wait
    countdown(wait / 1000)
    const ticks = setInterval(
      () => countdown(Math.max(1, Math.ceil((deadline - performance.now()) / 1000))),
      1000
    )
    const timer = setTimeout(() => {
      retries.current++
      automatic.current = true
      apply({ ...settings })
    }, wait)
    return () => {
      clearTimeout(timer)
      clearInterval(ticks)
    }
  }, [error, settings, auto])
  function closeText() {
    setTyping(false)
    video.current?.focus()
  }
  async function install(files: File[]) {
    if (installing) return
    if (!connected || !resolution) return tell('请等投屏连接成功后再安装')
    if (!files.length || !files.every((file) => /\.apk$/i.test(file.name))) return tell('请只拖入 APK 文件')
    setInstalling(true)
    tell('')
    try {
      const result = await adb.castInstall(files, scope)
      tell(typeof result === 'string' ? result : [result.summary, ...result.failures].join('\n'))
    } catch (e) {
      mediaError(e as Error)
    } finally {
      setInstalling(false)
    }
  }
  if (!settings) return null
  const live = connected && resolution
  const recordingSound = phase === 'recording' && recordingWithSound
  return (
    <div
      className="cast-view"
      role="main"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = live && !installing ? 'copy' : 'none'
        setDragging(!!live && !installing)
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (e.dataTransfer.files.length) void install(Array.from(e.dataTransfer.files))
      }}
    >
      <header>
        {actions.map(([label, code, Icon]) => (
          <button
            key={label}
            title={label}
            aria-label={label}
            disabled={!live || locked || viewOnly}
            onClick={() => player.current?.tap(code)}
          >
            <Icon size={18} />
          </button>
        ))}
        <button
          title={dark ? '点亮设备屏幕' : '熄屏投屏'}
          disabled={!live || locked || viewOnly}
          aria-pressed={dark}
          onClick={() => {
            player.current?.display(dark)
            dim(!dark)
            video.current?.focus()
          }}
        >
          {dark ? <Monitor /> : <MonitorOff />}
        </button>
        <button
          title="输入文本"
          aria-label="输入文本"
          disabled={!live || locked || viewOnly}
          onClick={() => setTyping(true)}
        >
          <TextCursorInput />
        </button>
        {viewOnly && <span className="cast-readonly">仅查看</span>}
        <span className="cast-space" />
        {!scope && (
          <>
            <button
              title={pinned ? '取消置顶' : '置顶'}
              aria-pressed={pinned}
              onClick={() => {
                void adb.castPin(!pinned).then(pin, mediaError)
                video.current?.focus()
              }}
            >
              {pinned ? <PinOff /> : <Pin />}
            </button>
            <button
              title={full ? '退出全屏' : '全屏'}
              onClick={() => {
                adb.castWindow(full ? 'exit' : 'full')
                video.current?.focus()
              }}
            >
              {full ? <Minimize /> : <Maximize />}
            </button>
          </>
        )}
      </header>
      <section>
        <video ref={video} tabIndex={0} aria-label="设备画面" muted autoPlay playsInline />
        {live && (
          <Overlay
            received={player.current!.received}
            key={resolution}
            scope={scope}
            video={video}
            layers={layers}
            revision={revision}
            refresh={() => refresh((n) => n + 1)}
          />
        )}
        {live && tools && tools.mode !== 'idle' && (
          <button
            title="停止操作"
            className="cast-stop"
            onClick={() => player.current?.command({ action: 'stop' })}
          >
            <Square fill="currentColor" />
            <span>
              {modes[tools.mode]} {tools.partners.join('、')}
            </span>{' '}
            · 停止
          </button>
        )}
        {dragging && <div className="cast-drop">松开以安装 APK 到当前投屏设备</div>}
        {installing && (
          <div className="cast-notice" role="status">
            正在处理 APK 安装…
          </div>
        )}
        {notice && !installing && (
          <div className="cast-notice" role="status">
            {notice}
          </div>
        )}
        {!live && (
          <div className="cast-status">
            {error ? (
              <>
                <p role="alert">{error}</p>
                {auto && (
                  <span>
                    {remaining || 2} 秒后重连 · 第 {retries.current + 1} 次
                  </span>
                )}
                <button onClick={() => apply({ ...settings })}>
                  <RotateCw />
                  重试
                </button>
                <button onClick={() => setAuto(!auto)}>{auto ? '暂停重连' : '恢复自动重连'}</button>
              </>
            ) : (
              <>
                <LoaderCircle className="cast-loading" />
                <span>{connected ? '正在等待画面，请确认设备已亮屏' : '正在连接设备…'}</span>
                {connected && !viewOnly && (
                  <button title="唤醒设备" onClick={() => player.current?.wake()}>
                    <Power /> 唤醒设备
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </section>
      <footer>
        <span
          title={settings.bitrate + ' Mbps · ≤ ' + settings.fps + ' FPS'}
          className={recordingSound ? 'cast-live cast-recording-live' : live ? 'cast-live' : ''}
        >
          {recordingSound
            ? '有声录制中'
            : phase === 'recording'
              ? '无声录制中'
              : live
                ? resolution
                : error
                  ? '已断开'
                  : '连接中'}
        </span>
        {live && (
          <span className="cast-quality">
            {settings.bitrate} Mbps · ≤ {settings.fps} FPS
          </span>
        )}
        {settings.clipboard && live && !viewOnly && (
          <ClipboardCheck size={15} aria-label="文本剪贴板同步已开启" />
        )}
        {settings.audio && !oldAudio && connected && (
          <button
            title={sound}
            aria-label={sound}
            disabled={sound === '音频不可用' || sound === '正在连接音频' || sound === '音频暂时中断'}
            onClick={() => player.current?.toggleSound()}
          >
            {sound === '音频播放中' ? <AudioLines /> : <VolumeX />}
          </button>
        )}
        <button title="保存截图" disabled={!live} onClick={() => void capture().catch(mediaError)}>
          <Camera />
        </button>
        <button
          title={
            phase === 'idle'
              ? checking
                ? '正在检测设备声音'
                : fallback
                  ? '开始无声录屏'
                  : settings.recordAudio
                    ? '开始带声音录屏'
                    : '开始录屏'
              : phase === 'recording'
                ? '停止录屏'
                : phase === 'starting'
                  ? '正在启动录屏'
                  : '正在接收录屏'
          }
          className={phase !== 'idle' ? 'cast-recording' : fallback ? 'cast-silent' : ''}
          disabled={phase === 'idle' ? !live || checking : phase !== 'recording'}
          onClick={() => void recording().catch(mediaError)}
        >
          {phase === 'idle' ? (
            fallback ? (
              <>
                <Video />
                无声
              </>
            ) : (
              <Video />
            )
          ) : phase === 'recording' ? (
            <Square fill="currentColor" />
          ) : (
            <LoaderCircle className="cast-loading" />
          )}
        </button>
        <button
          title="投屏工具"
          aria-label="投屏工具"
          disabled={!live || !tools}
          aria-pressed={Object.values(layers).some(Boolean)}
          onClick={() => showTools(true)}
        >
          <Wrench />
        </button>
        <button
          disabled={phase !== 'idle' || (!!live && !!tools && tools.mode !== 'idle')}
          title="投屏设置"
          aria-label="投屏设置"
          onClick={() => edit({ ...settings })}
        >
          <SlidersHorizontal />
        </button>
      </footer>
      {typing && live && !locked && (
        <TextInput
          close={closeText}
          send={(text) => {
            const sent = player.current?.pasteText(text)
            closeText()
            tell(sent ? '已发送粘贴请求' : '设备连接已断开')
          }}
        />
      )}
      {live && openTools && tools && (
        <Tools
          scope={scope}
          state={tools}
          layers={layers}
          setLayers={setLayers}
          close={closeTools}
          refresh={() => refresh((n) => n + 1)}
          command={(cmd) => player.current?.command(cmd)}
        />
      )}
      {draft && (
        <dialog
          ref={(el) => {
            if (el && !el.open) el.showModal()
          }}
          onCancel={() => edit(null)}
          aria-label="投屏设置"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              apply(draft)
              edit(null)
            }}
          >
            <h2>
              投屏设置
              <button
                type="button"
                title="关闭"
                onClick={() => {
                  edit(null)
                  video.current?.focus()
                }}
              >
                <X />
              </button>
            </h2>
            {(['size', 'bitrate', 'fps'] as const).map((key, i) => (
              <label key={key}>
                {['最长边', '视频码率', '帧率上限'][i]}
                <select
                  value={draft[key]}
                  onChange={(e) => edit({ ...draft, [key]: Number(e.target.value) })}
                >
                  {choices[key].map((n) => (
                    <option key={n} value={n}>
                      {n ? n + [' px', ' Mbps', ' FPS'][i] : '原始分辨率'}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              播放设备声音
              <input
                type="checkbox"
                disabled={oldAudio}
                checked={!oldAudio && draft.audio}
                onChange={(e) => edit({ ...draft, audio: e.target.checked })}
              />
            </label>
            <label>
              录制设备声音
              <input
                type="checkbox"
                disabled={oldAudio}
                checked={!oldAudio && draft.recordAudio}
                onChange={(e) => edit({ ...draft, recordAudio: e.target.checked })}
              />
            </label>
            {oldAudio && <p>设备声音需要 Android 11 或更高版本，当前仅支持无声录屏。</p>}
            {sdk === 30 && <p>Android 11 需要先解锁手机，再连接投屏以获取声音。</p>}
            {!oldAudio && recordingAudio === 'unavailable' && (
              <p>音频通道不可用，当前可无声录屏。应用并重连可重试。</p>
            )}
            {recordingAudio === 'stalled' && <p>音频暂时中断，收到新采样后将自动恢复。</p>}
            {reducedSize && <p>本次已自动降至 {reducedSize} 档，原画质设置已保留。</p>}
            {!oldAudio && draft.recordAudio && (
              <div className="cast-audio-offset">
                <span>录屏声音偏移</span>
                <output>{describeOffset(draft.recordAudioOffsetMs)}</output>
                <button
                  type="button"
                  disabled={!draft.recordAudioOffsetMs}
                  onClick={() => edit({ ...draft, recordAudioOffsetMs: 0 })}
                >
                  归零
                </button>
                <input
                  type="range"
                  aria-label="录屏声音偏移"
                  aria-valuetext={describeOffset(draft.recordAudioOffsetMs)}
                  min={-maxAudioOffsetMs}
                  max={maxAudioOffsetMs}
                  step={5}
                  value={draft.recordAudioOffsetMs}
                  onChange={(e) => edit({ ...draft, recordAudioOffsetMs: e.target.valueAsNumber })}
                />
                <small>声音慢就向左调，声音快就向右调。</small>
              </div>
            )}
            <label>
              仅查看模式
              <input
                type="checkbox"
                checked={draft.viewOnly}
                onChange={(e) => edit({ ...draft, viewOnly: e.target.checked })}
              />
            </label>
            <label>
              双向同步文本剪贴板
              <input
                type="checkbox"
                disabled={draft.viewOnly}
                checked={!draft.viewOnly && draft.clipboard}
                onChange={(e) => edit({ ...draft, clipboard: e.target.checked })}
              />
            </label>
            <label>
              充电时保持唤醒
              <input
                type="checkbox"
                checked={draft.stayAwake}
                onChange={(e) => edit({ ...draft, stayAwake: e.target.checked })}
              />
            </label>
            <p>
              {!oldAudio && draft.recordAudio
                ? '仅录设备内的声音，电脑静音不影响录音。投屏时手机可能静音，请勿在录制时旋转屏幕。'
                : '录屏保存为无声 MP4。'}
              最长 3 分钟。设置按设备保存。
            </p>
            <button type="submit">应用并重连</button>
          </form>
        </dialog>
      )}
    </div>
  )
}
