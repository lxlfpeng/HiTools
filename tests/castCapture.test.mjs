import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, open, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Input, BufferSource, MP4 } from 'mediabunny'
import { castCapture } from '../src/main/adb/screencast/capture.ts'
import { validateRecording } from '../src/main/adb/recordVideo.ts'

// A 32x32 green baseline IDR, AAC-LC silence and their decoder configurations.
function packet(hex, pts, flag = 0) {
  const data = Buffer.from(hex, 'hex')
  const header = Buffer.alloc(12)
  header.writeBigUInt64BE(BigInt(pts))
  header[0] |= flag
  header.writeUInt32BE(data.length, 8)
  return Buffer.concat([header, data])
}
const config = packet('000000016742c00ad9096c0440000003004000000f03c489920000000168cb83cb20', 0, 128)
const idr = packet('00000165888409f118a000235b1c000432638000884c9d75e0', 5000000, 64)
const sample = (pts) => packet('211004608c1c', pts)

async function setup(t, offsetMs = 0) {
  const dir = await mkdtemp(join(tmpdir(), 'cast-mp4-'))
  const path = join(dir, 'out.mp4')
  const file = await open(path, 'wx')
  t.after(async () => {
    await file.close()
    await rm(dir, { recursive: true, force: true })
  })
  const capture = castCapture(offsetMs)
  capture.video(Buffer.concat([Buffer.alloc(64), Buffer.from('h264'), Buffer.alloc(8)]))
  capture.audio(Buffer.concat([Buffer.from([0, 97, 97, 99]), packet('1190', 0, 128)]))
  let ready = 0
  const job = capture.start(file, () => {
    ready++
  })
  return { capture, job, path, ready: () => ready }
}
test('投屏封装从新的关键帧开始，按设备时间对齐先到的音频，静止画面保持到音频结束', async (t) => {
  const { capture, job, path, ready } = await setup(t)
  capture.audio(Buffer.concat([sample(4980000), sample(5001333), sample(5022666)]))
  capture.video(packet('00000141', 4900000))
  assert.equal(ready(), 0)
  for (const byte of Buffer.concat([config, idr])) capture.video(Buffer.of(byte))
  for (let i = 2; i < 96; i++) capture.audio(sample(5001333 + Math.round((i * 1024e6) / 48000)))
  assert.equal(ready(), 1)
  job.stop()
  assert.deepEqual(await job.done, { width: 32, height: 32, reason: '' })
  const data = await readFile(path)
  await validateRecording(path, data.length, true)
  const input = new Input({ source: new BufferSource(data), formats: [MP4] })
  t.after(() => input.dispose())
  const video = await input.getPrimaryVideoTrack(),
    audio = await input.getPrimaryAudioTrack()
  assert.equal(await audio.getCodec(), 'aac')
  assert.equal(await video.getCodec(), 'avc')
  assert.equal(await video.getCodedWidth(), 32)
  assert.equal(await video.getFirstTimestamp(), 0)
  assert.ok(Math.abs((await audio.getFirstTimestamp()) - 0.001333) < 0.001)
  assert.ok(Math.abs((await video.computeDuration()) - 2.049333) < 0.002)
  assert.ok(Math.abs((await audio.computeDuration()) - (await video.computeDuration())) < 0.002)
})
test('音频通道提前关闭时不会将无声录屏当作成功', async (t) => {
  const { capture, job } = await setup(t)
  capture.video(Buffer.concat([config, idr]))
  capture.audioEnd()
  await assert.rejects(job.done, /音频不可用/)
})
test('画面改变时自动结束并保留原尺寸的音视频片段', async (t) => {
  const { capture, job, path } = await setup(t)
  capture.video(Buffer.concat([config, idr]))
  capture.audio(sample(5000200))
  capture.video(packet('0000000167420000', 0, 128))
  const result = await job.done
  assert.match(result.reason, /画面尺寸/)
  assert.equal(result.width, 32)
  await validateRecording(path, (await readFile(path)).length, true)
})
test('无效音频标记或异常长度不能继续录音', () => {
  for (const bytes of [Buffer.alloc(4), Buffer.from('006161630000000000000000ffffffff', 'hex')]) {
    const session = castCapture()
    session.audio(bytes)
    assert.throws(() => session.start(null, () => {}), /音频不可用/)
  }
})

for (const [offsetMs, first, frames] of [
  [-70, 0.016333, 44],
  [50, 0.051, 48]
]) {
  test('录屏音频偏移 ' + offsetMs + ' ms 保留首帧并按整包裁掉越界音频', async (t) => {
    const { capture, job, path } = await setup(t, offsetMs)
    capture.audio(sample(4980000))
    capture.video(Buffer.concat([config, idr]))
    for (let n = 0; n < 48; n++) capture.audio(sample(5001000 + Math.round((n * 1024e6) / 48000)))
    job.stop()
    await job.done
    const input = new Input({ source: new BufferSource(await readFile(path)), formats: [MP4] })
    t.after(() => input.dispose())
    const video = await input.getPrimaryVideoTrack(),
      audio = await input.getPrimaryAudioTrack()
    assert.equal(await video.getFirstTimestamp(), 0)
    assert.ok(Math.abs((await audio.getFirstTimestamp()) - first) < 0.001)
    assert.ok(Math.abs((await audio.computeDuration()) - (first + (frames * 1024) / 48000)) < 0.001)
  })
}

test('手动停止早于断流超时，按源时间戳检查音轨末尾，不受正偏移影响', async (t) => {
  const { capture, job } = await setup(t, 500)
  capture.video(Buffer.concat([config, idr]))
  capture.audio(sample(5000200))
  capture.video(packet('00000141', 6100000))
  job.stop()
  assert.match((await job.done).reason, /音频中断/)
})

test('音频时间戳出现长间隙，保留中断前的部分录屏', async (t) => {
  const { capture, job } = await setup(t)
  capture.video(Buffer.concat([config, idr]))
  capture.audio(sample(5000200))
  capture.audio(sample(8000200))
  job.stop()
  assert.match((await job.done).reason, /音频中断/)
})

test('带负偏移且音视频源正常时不误报中断', async (t) => {
  const { capture, job } = await setup(t, -500)
  capture.video(Buffer.concat([config, idr]))
  capture.audio(sample(5500000))
  capture.video(packet('00000141', 5830000))
  job.stop()
  for (let i = 1; i < 42; i++) capture.audio(sample(5500000 + Math.round((i * 1024e6) / 48000)))
  assert.equal((await job.done).reason, '')
})

test('录制过程中音频套接字关闭，部分录屏保留明确原因', async (t) => {
  const { capture, job } = await setup(t)
  capture.video(Buffer.concat([config, idr]))
  capture.audio(sample(5000200))
  capture.audioEnd()
  assert.match((await job.done).reason, /音频中断/)
})

function keyframeAt(pts) {
  const frame = Buffer.from(idr)
  frame.writeBigUInt64BE((1n << 62n) | BigInt(pts))
  return Buffer.concat([config, frame])
}

test('首包迟到时丢弃已缓存的旧画面，使用重置后的关键帧对齐并保留用户偏移', async (t) => {
  const { capture, job, path, ready } = await setup(t, 100)
  capture.video(Buffer.concat([config, idr, packet('00000141', 5100000)]))
  capture.audio(sample(8355000))
  const premature = ready()
  capture.video(keyframeAt(8400000))
  capture.audio(sample(8401000))
  job.stop()
  assert.equal((await job.done).reason, '')
  assert.equal(premature, 0)
  assert.equal(ready(), 1)
  const input = new Input({ source: new BufferSource(await readFile(path)), formats: [MP4] })
  t.after(() => input.dispose())
  const video = await input.getPrimaryVideoTrack(),
    audio = await input.getPrimaryAudioTrack()
  assert.equal(await video.getFirstTimestamp(), 0)
  assert.ok(Math.abs((await audio.getFirstTimestamp()) - 0.101) < 0.001)
  assert.ok((await video.computeDuration()) < 0.13)
})

test('重新请求关键帧后音频仍严重滞后，拒绝报告录制成功', async (t) => {
  const { capture, job, ready } = await setup(t)
  capture.video(Buffer.concat([config, idr]))
  capture.audio(sample(7000000))
  capture.video(keyframeAt(7050000))
  capture.audio(sample(9100000))
  job.stop()
  await assert.rejects(job.done, /音视频.*对齐/)
  assert.equal(ready(), 0)
})

const aacAt = (index) => sample(5000000 + Math.round((index * 1024e6) / 48000))

function movingVideo(capture) {
  capture.video(keyframeAt(5000000))
  for (let i = 0; i < 47; i++) capture.audio(aacAt(i))
  capture.video(keyframeAt(6000000))
}

for (const offset of [-75, -500, 0]) {
  test('停止后只补齐末帧所需的真实 AAC 包，偏移 ' + offset + ' ms', async (t) => {
    const { capture, job, path } = await setup(t, offset)
    movingVideo(capture)
    job.stop()
    job.stop()
    capture.video(keyframeAt(6300000))
    capture.audio(Buffer.concat(Array.from({ length: 35 }, (_, i) => aacAt(i + 47))))
    assert.equal((await job.done).reason, '')
    const input = new Input({ source: new BufferSource(await readFile(path)), formats: [MP4] })
    t.after(() => input.dispose())
    const audio = await input.getPrimaryAudioTrack()
    const video = await input.getPrimaryVideoTrack()
    const end = await audio.computeDuration()
    assert.ok(end >= 1.016 && end < 1.039, String(end))
    assert.ok(Math.abs(end - (await video.computeDuration())) < 0.002)
    assert.equal((await video.computePacketStats()).packetCount, 2)
    assert.equal(
      (await audio.computePacketStats()).packetCount,
      Math.ceil(((1.016666 - offset / 1000) * 48000) / 1024) - Math.ceil((-offset * 48) / 1024)
    )
  })
}

test('收尾期间音频通道断开时保留中断提示', async (t) => {
  const { capture, job } = await setup(t, -75)
  movingVideo(capture)
  job.stop()
  capture.audioEnd()
  assert.match((await job.done).reason, /音频中断/)
})

test('收尾等不到音频时限时退出并提示尾音缺失', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { capture, job } = await setup(t, -75)
  movingVideo(capture)
  job.stop()
  t.mock.timers.tick(700)
  assert.match((await job.done).reason, /结尾/)
})

test('停止期间时间戳跳到末帧之后，不用后续无关音频填补缺口', async (t) => {
  const { capture, job, path } = await setup(t, -75)
  movingVideo(capture)
  job.stop()
  capture.audio(sample(7000000))
  assert.match((await job.done).reason, /结尾/)
  const input = new Input({ source: new BufferSource(await readFile(path)), formats: [MP4] })
  t.after(() => input.dispose())
  assert.ok((await (await input.getPrimaryVideoTrack()).computeDuration()) < 1.01)
})

test('用户放弃录屏时取消正在进行的收尾等待', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { capture, job } = await setup(t, -500)
  movingVideo(capture)
  job.stop()
  job.stop(true)
  t.mock.timers.tick(1000)
  assert.equal((await job.done).reason, '')
})

test('达到三分钟自动停止也会接收与最后一帧匹配的音频', async (t) => {
  // Fire only the duration limit, without advancing the independent audio watchdog.
  const timers = t.mock.method(globalThis, 'setTimeout')
  const { capture, job, path } = await setup(t, -75)
  movingVideo(capture)
  const limit = timers.mock.calls.find(({ arguments: args }) => args[1] === 180000)
  assert.ok(limit)
  limit.arguments[0]()
  capture.video(keyframeAt(6200000))
  for (let i = 47; i < 60; i++) capture.audio(aacAt(i))
  assert.equal((await job.done).reason, '')
  const input = new Input({ source: new BufferSource(await readFile(path)), formats: [MP4] })
  t.after(() => input.dispose())
  const audioEnd = await (await input.getPrimaryAudioTrack()).computeDuration()
  assert.ok(audioEnd >= 1.016 && audioEnd < 1.039, String(audioEnd))
  assert.ok(Math.abs(audioEnd - (await (await input.getPrimaryVideoTrack()).computeDuration())) < 0.002)
})

test('纯视频录屏不依赖 AAC，在静止画面按实际录制时间保留末帧', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cast-video-'))
  const path = join(dir, 'silent.mp4')
  const file = await open(path, 'wx')
  t.after(async () => {
    await file.close()
    await rm(dir, { recursive: true, force: true })
  })
  const capture = castCapture(-75)
  capture.video(Buffer.concat([Buffer.alloc(64), Buffer.from('h264'), Buffer.alloc(8)]))
  let ready = 0
  const job = capture.start(file, () => ready++, false)
  capture.video(packet('00000141', 4900000))
  assert.equal(ready, 0)
  capture.video(keyframeAt(5000000))
  assert.equal(ready, 1)
  capture.audioEnd()
  await new Promise((resolve) => setTimeout(resolve, 100))
  job.stop()
  assert.equal((await job.done).reason, '')
  const data = await readFile(path)
  await validateRecording(path, data.length, false)
  const input = new Input({ source: new BufferSource(data), formats: [MP4] })
  t.after(() => input.dispose())
  assert.equal(await input.getPrimaryAudioTrack(), null)
  const video = await input.getPrimaryVideoTrack()
  assert.ok((await video.computeDuration()) >= 0.09)
  assert.equal(await video.getFirstTimestamp(), 0)
})

test('音频中断保留部分录屏，之后同一投屏会话可立即改录无声视频', async (t) => {
  const { capture, job } = await setup(t)
  movingVideo(capture)
  capture.audioEnd()
  assert.match((await job.done).reason, /音频中断/)
  const dir = await mkdtemp(join(tmpdir(), 'cast-retry-'))
  const path = join(dir, 'retry.mp4')
  const file = await open(path, 'wx')
  t.after(async () => {
    await file.close()
    await rm(dir, { recursive: true, force: true })
  })
  const retry = capture.start(file, () => {}, false)
  capture.video(keyframeAt(7000000))
  capture.video(keyframeAt(8500000))
  retry.stop()
  assert.equal((await retry.done).reason, '')
  const input = new Input({ source: new BufferSource(await readFile(path)), formats: [MP4] })
  t.after(() => input.dispose())
  assert.equal(await input.getPrimaryAudioTrack(), null)
  const video = await input.getPrimaryVideoTrack()
  assert.equal((await video.computePacketStats()).packetCount, 2)
  assert.ok((await video.computeDuration()) >= 1.5)
})
