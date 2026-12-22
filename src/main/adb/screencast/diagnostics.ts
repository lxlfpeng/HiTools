// Parse stdout and stderr independently. Keep only a partial line and the
// evidence from its Java exception, independently of the UI's rolling log.
function diagnosticStream(now: () => number) {
  let pending = ''
  let injecting = false
  let denied = false
  let afterHeading = false
  let codecFailure = false
  let videoThread = false
  let fatalAudio = false
  let ambiguousAudioUntil = -Infinity
  let video = false
  let input = false

  function line(raw: string) {
    const text = raw.trim()
    if (!text) return
    const frame = /^at\s+/.test(text)
    const cause = /^Caused by:/.test(text)
    if (!frame && !cause && !/^\.\.\. \d+ more/.test(text)) {
      injecting = denied = false
      // A server heading may be followed by the exception name on its own line.
      if (!afterHeading || !/^[\w.$]+(?:Exception|Error)\b/.test(text)) {
        codecFailure = videoThread = false
        ambiguousAudioUntil = -Infinity
      }
    }
    afterHeading =
      /^(?:\[server\]\s*)?(?:ERROR: |WARN: |Exception on thread |Audio encoding (?:error|failed))/i.test(text)
    if (!/clipboard/i.test(text)) {
      injecting ||= /\.injectInputEvent\(/.test(text)
      denied ||= /SecurityException\b|permission deni/i.test(text)
      input ||=
        (injecting && denied) ||
        /INJECT_EVENTS|USB debugging \(Security Settings\)|(?:inject(?:ing|InputEvent)|input injection).{0,160}(?:requires permission|permission deni|not allowed|not permitted)|(?:permission deni|securityexception).{0,160}(?:injectInputEvent|injecting (?:input|to another application)|input injection)/i.test(
          text
        )
    }

    // Explicit initialization failures and uncaught thread exceptions survive
    // slow teardown. Android 11's foreground restriction is not fatal.
    fatalAudio ||=
      /could not create (?:default )?audio encoder|audio encoder (?:error|failed)|exception on thread (?:Thread\[(?:#\d+,)?|")audio-(?:encoder|in|out)\b/i.test(
        text
      )
    // scrcpy logs "Audio encoding error" for both startup failure and a
    // nonfatal output write. Use recency only for a log without a known origin.
    if (/audio encoding (?:error|failed)/i.test(text)) ambiguousAudioUntil = now() + 3000
    if (/AudioEncoder\.outputThread\(/.test(text)) ambiguousAudioUntil = -Infinity

    // MediaCodec is shared by audio and video. "size" on its own is ambiguous.
    videoThread ||= /exception on thread (?:Thread\[(?:#\d+,)?|")video\b/i.test(text)
    codecFailure ||= /MediaCodec.*(?:CodecException|size|resolution)/i.test(text)
    if (
      codecFailure &&
      !videoThread &&
      /AudioEncoder\.(?:encode|createMediaCodec)\(|audio buffer size/i.test(text)
    )
      fatalAudio = true
    video ||=
      /Capture\/encoding error|could not create (?:default )?video encoder|video encoder (?:failed|error)/i.test(
        text
      ) ||
      (codecFailure && (videoThread || /SurfaceEncoder\.|video (?:size|resolution)/i.test(text)))
  }

  return {
    get fatalAudio() {
      return fatalAudio
    },
    get audio() {
      return fatalAudio || now() < ambiguousAudioUntil
    },
    get video() {
      return video
    },
    get input() {
      return input
    },
    append(chunk: string) {
      // Discard the rest of an oversized line until the newline, so a split
      // cannot turn the suffix into a separate exception.
      const parts = chunk.split('\n')
      for (let i = 0; i < parts.length; i++) {
        pending += parts[i].slice(0, 8192 - pending.length)
        if (i < parts.length - 1) {
          line(pending)
          pending = ''
        }
      }
    },
    finish() {
      if (pending) line(pending)
      pending = ''
    }
  }
}

export function castDiagnostics(now = () => performance.now()) {
  const stdout = diagnosticStream(now)
  const stderr = diagnosticStream(now)
  return {
    text: '',
    get fatalAudio() {
      return stdout.fatalAudio || stderr.fatalAudio
    },
    get audio() {
      return stdout.audio || stderr.audio
    },
    get video() {
      return stdout.video || stderr.video
    },
    get input() {
      return stdout.input || stderr.input
    },
    append(chunk: string, stream: 'stdout' | 'stderr' = 'stderr') {
      const parser = stream === 'stdout' ? stdout : stderr
      parser.append(chunk)
      this.text = (this.text + chunk).slice(-1500)
    },
    finish() {
      stdout.finish()
      stderr.finish()
    }
  }
}

export function lowerSize(current: number) {
  return [1920, 1280, 1080, 720].find((size) => !current || size < current)
}

export type CastFallback = { size?: number; disableAudio?: boolean; viewOnly?: boolean }
