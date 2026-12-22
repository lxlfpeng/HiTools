import { test } from 'node:test'
import assert from 'node:assert/strict'
import { castDiagnostics, lowerSize } from '../src/main/adb/screencast/diagnostics.ts'

test('降级阶梯覆盖原始和有限分辨率，到 720 停止', () => {
  assert.deepEqual([0, 1920, 1280, 1080, 720].map(lowerSize), [1920, 1280, 1080, 720, undefined])
})

test('分段和长日志保留错误类别且诊断文本有界', () => {
  const log = castDiagnostics()
  log.append('Could not create default au')
  log.append('dio encoder for aac\n' + 'x'.repeat(4000))
  assert.ok(log.audio)
  assert.ok(!log.video)
  assert.ok(log.text.length <= 1500)
  log.append(
    'Capture/encoding error: android.media.MediaCodec$CodecException: invalid size\n' + 'x'.repeat(3000)
  )
  assert.ok(log.video)
})

test('剪贴板和普通权限异常不能误判为输入权限受限', () => {
  const log = castDiagnostics()
  log.append(
    'SecurityException: permission denied reading clipboard\nPermission Denial: package does not belong to uid\n'
  )
  assert.equal(log.input, false)
  log.append('java.lang.SecurityException: Injecting to another application requires permission\n')
  assert.ok(log.input)
})

test('仅在存在拒绝证据时识别输入限制，支持分段日志', () => {
  const log = castDiagnostics()
  log.append('java.lang.SecurityException: Permission denied during inject')
  log.append('InputEvent\n')
  assert.ok(log.input)
})

test('Android 11 前台限制和运行时采集中断不代表编码器崩溃', () => {
  const log = castDiagnostics()
  log.append('Failed to start audio capture\nOn Android 11, audio capture must be started in the foreground')
  log.append('\nAudio capture error: java.io.IOException\n')
  assert.equal(log.audio, false)
})
test('音频线程配置编码器时崩溃，支持分段和长堆栈', () => {
  const log = castDiagnostics()
  log.append('[server] ERROR: Exception on thread Thread[audio-enc')
  log.append('oder,5,main]\nandroid.media.MediaCodec$CodecException: Error 0xfffffff4\n' + 'x'.repeat(3000))
  assert.ok(log.audio)
  assert.equal(log.video, false)
})
test('区分非音频线程异常和正常音频调用栈', () => {
  const log = castDiagnostics()
  log.append(
    'Exception on thread Thread[video,5,main]\nandroid.media.MediaCodec$CodecException: invalid size\n'
  )
  log.append('    at com.genymobile.scrcpy.audio.AudioEncoder.encode(AudioEncoder.java:235)\n')
  assert.equal(log.audio, false)
  assert.ok(log.video)
})
test('反射调用和权限异常分行时只关联同一输入调用栈', () => {
  const log = castDiagnostics()
  log.append(
    'java.lang.reflect.InvocationTargetException\n    at com.genymobile.scrcpy.wrappers.InputManager.injectInputEvent(InputManager.java:51)\n'
  )
  log.append(
    '[server] ERROR: Could not read clipboard\nCaused by: java.lang.SecurityException: Permission denied\n'
  )
  assert.equal(log.input, false)
  log.append(
    '[server] ERROR: Could not invoke method\njava.lang.reflect.InvocationTargetException\n    at com.genymobile.scrcpy.wrappers.InputManager.injectInputEvent(InputManager.java:51)\n'
  )
  log.append(
    '    at com.genymobile.scrcpy.control.Controller.injectKeycode(Controller.java:312)\nCaused by: java.lang.Secur'
  )
  log.append('ityException: Permission denied\n')
  assert.ok(log.input)
})
test('支持先出现安全异常再出现系统输入堆栈', () => {
  const log = castDiagnostics()
  log.append(
    'java.lang.SecurityException: Permission denied\n    at android.hardware.input.InputManager.inject'
  )
  log.append('InputEvent(InputManager.java:813)\n')
  assert.ok(log.input)
})

test('旧音频编码日志不影响后续断开，普通日志不会延长错误有效期', () => {
  let now = 0
  const log = castDiagnostics(() => now)
  log.append('Audio encoding error: java.io.IOException\n')
  assert.equal(log.audio, true)
  now = 10000
  log.append('Display changed\n')
  assert.equal(log.audio, false)
  log.append('Exception on thread Thread[audio-encoder,5,main]\n')
  assert.equal(log.audio, true)
})

test('创建失败和音频线程崩溃不随等待退出的时间失效', () => {
  for (const message of [
    'Could not create default audio encoder for aac',
    'Exception on thread Thread[audio-encoder,5,main]'
  ]) {
    let now = 0
    const log = castDiagnostics(() => now)
    log.append(message + '\n')
    now = 15000
    log.append('server shutting down\n')
    assert.ok(log.audio)
  }
})
test('输出线程的写入异常不触发整场投屏的无声重连', () => {
  const log = castDiagnostics()
  log.append('[server] ERROR: Audio encoding error\njava.io.IOException: write failed\n')
  log.append('    at com.genymobile.scrcpy.audio.AudioEncoder.outputThread(AudioEncoder.java:127)\n')
  assert.ok(!log.audio && !log.video)
})
test('MediaCodec 大小异常按调用栈区分音频、视频和未知来源', () => {
  for (const [source, audio, video] of [
    ['', false, false],
    ['audio.AudioEncoder.encode', true, false],
    ['video.SurfaceEncoder.streamCapture', false, true]
  ]) {
    const log = castDiagnostics()
    log.append('android.media.MediaCodec$CodecException: invalid size\n')
    if (source) log.append('    at com.genymobile.scrcpy.' + source + '(Native Method)\n')
    assert.deepEqual([log.audio, log.video], [audio, video])
  }
})
test('权限异常在超长调用栈、跨行和逐字节分包下判断一致', () => {
  const frames =
    '    at android.hardware.input.InputManager.injectInputEvent(InputManager.java:51)\r\n' +
    '    at com.genymobile.scrcpy.control.Controller.injectKeycode(Controller.java:312)\r\n'.repeat(30)
  for (const [detail, want] of [
    ['Permission denied', true],
    ['Permission denied reading clipboard', false]
  ]) {
    const full = frames + 'Caused by: java.lang.SecurityException: ' + detail + '\r\n'
    for (const n of [1, 127, full.length]) {
      const log = castDiagnostics()
      for (let i = 0; i < full.length; i += n) log.append(full.slice(i, i + n))
      assert.equal(log.input, want)
      assert.ok(log.text.length <= 1500)
    }
  }
})
test('权限调用栈允许中间空行，但不能跨越新的异常或服务日志', () => {
  for (const [separator, expected] of [
    ['\r\n \n', true],
    ['\n[server] ERROR: could not read clipboard\n', false],
    ['\njava.lang.reflect.InvocationTargetException\n', false]
  ]) {
    const log = castDiagnostics()
    log.append('    at android.hardware.input.InputManager.injectInputEvent(InputManager.java:51)\n')
    log.append(separator)
    log.append('Caused by: java.lang.SecurityException: Permission denied\n')
    assert.equal(log.input, expected)
  }
})
test('等待完整权限异常行后再判断，避免误锁剪贴板和输入', () => {
  const log = castDiagnostics()
  log.append(
    '    at android.hardware.input.InputManager.injectInputEvent(InputManager.java:51)\nCaused by: java.lang.SecurityException:'
  )
  assert.equal(log.input, false)
  log.append(' Permission denied reading clipboard\n')
  assert.equal(log.input, false)
})
test('独立解析 stdout 和 stderr，不拼接无关异常', () => {
  const log = castDiagnostics()
  log.append('    at android.hardware.input.InputManager.injectInputEvent(InputManager.java:51)\n', 'stdout')
  log.append('Caused by: java.lang.SecurityException: Permission denied\n', 'stderr')
  assert.equal(log.input, false)
  log.append('Caused by: java.lang.SecurityException: Permission denied\n', 'stdout')
  assert.equal(log.input, true)
})
test('命令结束时处理没有换行符的最后一条异常', () => {
  const log = castDiagnostics()
  log.append('Could not create default audio encoder for aac')
  log.finish()
  assert.ok(log.audio)
})

test('独立 Java 异常之间不传递 MediaCodec 错误和线程来源', () => {
  for (const source of ['video.SurfaceEncoder.streamCapture', 'audio.AudioEncoder.encode']) {
    const log = castDiagnostics()
    log.append('android.media.MediaCodec$CodecException: invalid size\n')
    log.append('java.lang.IllegalStateException: display removed\n')
    log.append('    at com.genymobile.scrcpy.' + source + '(Native Method)\n')
    assert.deepEqual([log.video, log.audio], [false, false])
  }
  const log = castDiagnostics()
  log.append('Exception on thread Thread[video,5,main]\njava.lang.IllegalStateException: display removed\n')
  log.append('android.media.MediaCodec$CodecException: invalid size\n')
  assert.equal(log.video, false)
})

test('同一异常的线程标题、异常名称和嵌套原因仍可关联', () => {
  const log = castDiagnostics()
  log.append('Exception on thread Thread[video,5,main]\njava.lang.IllegalStateException\n')
  log.append('Caused by: android.media.MediaCodec$CodecException: invalid size\n')
  assert.equal(log.video, true)
})

test('超时降级只使用致命音频证据，不能使用短时的模糊错误', () => {
  const log = castDiagnostics()
  log.append('Audio encoding error\njava.io.IOException: write failed\n')
  assert.equal(log.audio, true)
  assert.equal(log.fatalAudio, false)
  log.append('Could not create default audio encoder for aac\n')
  assert.equal(log.fatalAudio, true)
})
