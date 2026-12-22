import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import * as cast from '../src/shared/screencast.ts'

test('投屏只接受支持的画质参数，码率从 Mbps 转换到 bit/s', () => {
  assert.deepEqual(cast.serverArgs({ ...cast.defaults, size: 1280, bitrate: 6, fps: 60 }), [
    'max_size=1280',
    'video_bit_rate=6000000',
    'max_fps=60'
  ])
  for (const patch of [{ size: '720; id' }, { bitrate: -1 }, { fps: NaN }, { size: 999999 }, { fps: '60' }]) {
    assert.throws(() => cast.serverArgs({ ...cast.defaults, ...patch }))
  }
})
test('内置服务端和已验证的官方发布包一致', () => {
  assert.equal(
    createHash('sha256').update(readFileSync('build/scrcpy-server.jar')).digest('hex'),
    cast.server.sha256
  )
})
test('竖屏和横屏都排除黑边，拖动超出画面时停在最后一个像素', () => {
  const rect = { left: 10, top: 30, width: 400, height: 400 }
  assert.equal(cast.position(rect, 720, 1440, 80, 140), null)
  assert.deepEqual(cast.position(rect, 720, 1440, 210, 130), {
    pointerX: 360,
    pointerY: 360,
    videoWidth: 720,
    videoHeight: 1440
  })
  assert.equal(cast.position(rect, 1440, 720, 80, 70), null)
  assert.deepEqual(cast.position(rect, 1440, 720, 450, 400, true), {
    pointerX: 1439,
    pointerY: 719,
    videoWidth: 1440,
    videoHeight: 720
  })
  assert.equal(cast.position(rect, 0, 0, 10, 30), null)
})

test('投屏默认关闭声音和剪贴板，拒绝损坏的偏好值', () => {
  assert.equal(cast.defaults.audio, false)
  assert.equal(cast.defaults.clipboard, false)
  assert.throws(() => cast.serverArgs({ ...cast.defaults, clipboard: 'true' }))
  assert.throws(() => cast.serverArgs({ ...cast.defaults, audio: 1 }))
})

import { groupControls, remap } from '../src/main/adb/screencast/group.ts'
function touch(action = 0) {
  const b = Buffer.alloc(32)
  b[0] = 2
  b[1] = action
  b.writeUInt32BE(40, 10)
  b.writeUInt32BE(200, 14)
  b.writeUInt16BE(160, 18)
  b.writeUInt16BE(320, 20)
  return b
}
test('同步坐标按各自的视频尺寸转换，过滤文字、剪贴板、键盘和错误包', () => {
  const b = touch()
  const scaled = Buffer.from(remap(b, 320, 800))
  assert.equal(scaled.readUInt32BE(10), 80)
  assert.equal(scaled.readUInt32BE(14), 500)
  assert.equal(scaled.readUInt16BE(18), 320)
  assert.equal(b.readUInt16BE(18), 160)
  for (const bytes of [b.subarray(0, 31), [1, 2], [9, 1], [10, 0], Buffer.alloc(14)])
    assert.equal(remap(Uint8Array.from(bytes), 320, 800), null)
  assert.equal(remap(b, 320, 160), null)
  const wheel = Buffer.alloc(21)
  wheel[0] = 3
  b.copy(wheel, 1, 10, 22)
  assert.equal(Buffer.from(remap(wheel, 320, 800)).readUInt32BE(5), 500)
})
test('同步只发往勾选的当前连接，停止时松手，重连不继承授权', () => {
  const group = groupControls()
  const a = [],
    b = [],
    c = []
  let state
  const join = (name, out) =>
    group.join(
      name,
      (bytes) => out.push(bytes),
      (v) => {
        if (name === 'a') state = v
      }
    )
  const source = join('a', a),
    target = join('b', b)
  source.resize(160, 320)
  target.resize(320, 640)
  const id = state.peers[0].id
  source.command({ action: 'sync', ids: [id] })
  source.input(touch())
  assert.equal(b.length, 1)
  source.command({ action: 'stop' })
  assert.equal(b[1][1], 1)
  source.command({ action: 'sync', ids: [id] })
  target.close()
  join('b', c).resize(320, 640)
  source.command({ action: 'sync', ids: [id] })
  source.input(touch())
  assert.equal(c.length, 0)
  assert.equal(state.mode, 'idle')
  source.close()
})
test('取消回放会抬起触点并取消剩余动作', async () => {
  const sent = []
  let state
  const source = groupControls().join(
    'a',
    (bytes) => sent.push(bytes),
    (v) => (state = v)
  )
  source.resize(160, 320)
  source.command({ action: 'record' })
  source.input(touch())
  await new Promise((r) => setTimeout(r, 60))
  source.input(touch(1))
  source.command({ action: 'stop' })
  source.command({ action: 'play' })
  source.command({ action: 'stop' })
  assert.deepEqual(
    sent.map((b) => b[1]),
    [0, 1]
  )
  await new Promise((r) => setTimeout(r, 90))
  assert.equal(sent.length, 2)
  source.command({ action: 'clear' })
  assert.equal(state.count, 0)
  source.close()
})

test('多台目标同时接收，任一目标旋转都会停止本组并释放触摸', () => {
  const group = groupControls()
  let state
  const a = group.join(
    'a',
    () => {},
    (v) => (state = v)
  )
  a.resize(160, 320)
  const data = [[], [], []]
  const targets = data.map((out, i) => {
    const t = group.join(
      String(i),
      (b) => out.push(b),
      () => {}
    )
    t.resize(320, 640)
    return t
  })
  const ids = state.peers.slice(0, 2).map((p) => p.id)
  a.command({ action: 'sync', ids })
  a.input(touch())
  a.input(touch(2))
  targets[1].resize(640, 320)
  a.input(touch(1))
  assert.equal(state.mode, 'idle')
  assert.deepEqual(
    data.map((out) => out.map((b) => b[1])),
    [[0, 2, 1], [0, 2, 1], []]
  )
  a.close()
  for (const target of targets) target.close()
})

test('导出的操作能跨会话按分辨率回放，不保存设备标识或文本，不在导入时执行', async () => {
  const out = []
  const source = groupControls().join(
    'private-device',
    (b) => out.push(b),
    () => {}
  )
  source.resize(160, 320)
  source.command({ action: 'record' })
  source.input(touch())
  source.input(Buffer.from([9, 1, 2, 3]))
  source.input(touch(1))
  source.command({ action: 'stop' })
  const json = source.exportActions()
  assert.ok(!json.includes('private-device'))
  assert.equal(JSON.parse(json).events.length, 2)
  source.close()
  const target = groupControls().join(
    'other',
    (b) => out.push(b),
    () => {}
  )
  target.resize(320, 640)
  target.importActions(json)
  assert.equal(out.length, 0)
  assert.throws(() => target.importActions(json))
  target.command({ action: 'play' })
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(out.length, 2)
  assert.equal(Buffer.from(out[0]).readUInt32BE(10), 80)
  target.close()
  assert.throws(() => target.exportActions())
})
test('操作文件拒绝不匹配的方向、越界坐标、非导航键、非法时序、过长或未闭合的手势', () => {
  const s = groupControls().join(
    'one',
    () => assert.fail(),
    () => {}
  )
  s.resize(160, 320)
  const valid = {
    format: 'hitools-actions',
    version: 1,
    width: 160,
    height: 320,
    events: [
      [0, 'down', 1, 2],
      [40, 'up', 1, 2]
    ]
  }
  for (const patch of [
    { version: 2 },
    { width: 640 },
    { events: [] },
    {
      events: [
        [0, 'keyDown', 26],
        [40, 'keyUp', 26]
      ]
    },
    {
      events: [
        [0, 'down', 160, 60],
        [10, 'up', 1, 2]
      ]
    },
    { events: [[0, 'down', 1, 2]] },
    {
      events: [
        [0, 'down', 1, 2],
        [180001, 'up', 1, 2]
      ]
    },
    {
      events: [
        [0, 'down', 1, 2],
        [10, 'move', 2, 2],
        [9, 'up', 1, 2]
      ]
    },
    { events: [[0, 'paste', 'secret']] },
    { events: Array(20001).fill([0, 'scroll', 1, 2, 1, 2]) }
  ]) {
    assert.throws(() => s.importActions(JSON.stringify({ ...valid, ...patch })))
  }
  s.importActions(JSON.stringify(valid))
  s.close()
})

test('拖动中结束录制会自动补齐抬手动作，导入时可以完整还原', () => {
  const s = groupControls().join(
    'source',
    () => {},
    () => {}
  )
  s.resize(160, 320)
  s.command({ action: 'record' })
  s.input(touch())
  s.input(touch(2))
  s.command({ action: 'stop' })
  assert.deepEqual(
    JSON.parse(s.exportActions()).events.map((row) => row[1]),
    ['down', 'move', 'up']
  )
  s.close()
})

test('模拟器通用硬件序列号不允许跨连接复用投屏或剪贴板', () => {
  assert.equal(cast.stableCastIdentity('emulator-5650', 'EMULATOR37X2X12X0'), false)
  assert.equal(cast.stableCastIdentity('emulator-5652', 'unique'), false)
  assert.equal(cast.stableCastIdentity('192.168.1.32:5555', 'EMULATOR37X2X12X0'), false)
  assert.equal(cast.stableCastIdentity('usb-device', 'unknown'), false)
  assert.equal(cast.stableCastIdentity('192.168.1.32:5555', 'real-id'), true)
})

test('保持唤醒默认关闭，仅开启后追加 scrcpy 参数，拒绝伪造开关', () => {
  assert.equal(cast.defaults.stayAwake, false)
  assert.equal(cast.serverArgs({ ...cast.defaults, stayAwake: true }).at(-1), 'stay_awake=true')
  assert.throws(() => cast.serverArgs({ ...cast.defaults, stayAwake: 'true' }))
})
test('单次粘贴允许多行 UTF-8，拒绝空内容、超长内容和不完整的控制消息', () => {
  const value = '中a\n🙂'
  assert.equal(cast.textSize(value), 9)
  const bytes = Buffer.alloc(23)
  bytes[0] = 9
  bytes[9] = 1
  bytes.writeUInt32BE(9, 10)
  bytes.write(value, 14)
  assert.ok(cast.isManualPaste(bytes))
  assert.ok(!cast.isManualPaste(bytes.subarray(0, 22)))
  for (const pos of [0, 2, 9, 10]) {
    const bad = Buffer.from(bytes)
    bad[pos] ^= 1
    assert.ok(!cast.isManualPaste(bad))
  }
  assert.ok(!cast.isManualPaste(bytes.subarray(0, 14)))
  assert.ok(!cast.isManualPaste(Buffer.alloc(60015)))
})

test('录制设备声音必须明确开启，录音使用 AAC，普通播放保留 Opus', () => {
  assert.equal(cast.defaults.recordAudio, false)
  assert.throws(() => cast.serverArgs({ ...cast.defaults, recordAudio: 'false' }))
  assert.ok(cast.serverArgs({ ...cast.defaults, audio: true }).includes('audio_codec=opus'))
  assert.ok(cast.serverArgs({ ...cast.defaults, audio: true, recordAudio: true }).includes('audio_codec=aac'))
})

test('新设备默认不偏移录屏声音，拒绝超出范围、非整数及非数字的校准值', () => {
  assert.equal(cast.defaults.recordAudioOffsetMs, 0)
  for (const value of [-501, 501, Infinity, null, 3.5, '-70'])
    assert.throws(() => cast.serverArgs({ ...cast.defaults, recordAudioOffsetMs: value }))
  for (const value of [-500, 0, 500])
    assert.doesNotThrow(() => cast.serverArgs({ ...cast.defaults, recordAudioOffsetMs: value }))
})
