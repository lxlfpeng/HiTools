import fs from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
const path = (name) => join(import.meta.dirname, name)
const args = process.argv.slice(2)
if (args[0] === 'version') console.log('Android Debug Bridge version 1.0.41')
const other = args[1] === '2'
// Exercise the compatibility path on the second device only.
if (other && args.includes('-T')) {
  console.error('error: device only supports allocating a pty')
  process.exit(1)
}
const changed = fs.existsSync(path('new-id'))
if (args[0] === 'devices') {
  console.log('cast-test device model:Pixel transport_id:' + (changed ? '3' : '1'))
  console.log('second device model:Pixel transport_id:2')
}
if (args.at(-1) === 'getprop ro.build.version.sdk')
  console.log(fs.existsSync(path('sdk')) ? fs.readFileSync(path('sdk'), 'utf8') : '36')
else if (args.at(-1).startsWith('getprop'))
  console.log(
    other && !fs.existsSync(path('same-hardware'))
      ? 'other-hardware'
      : fs.existsSync(path('wrong'))
        ? 'replacement'
        : 'cast-test'
  )
if (args.includes('--no-rebind')) fs.writeFileSync(path(args.at(-2).split(':')[1]), args.at(-1).slice(4))
if (args.includes('--remove')) fs.unlinkSync(path(args.at(-1).split(':')[1]))
const slowLegacy = other && fs.existsSync(path('slow-legacy'))
if (slowLegacy && args.includes('push')) await new Promise((resolve) => setTimeout(resolve, 12000))
const cmd = args.at(-1)
if (cmd === 'am get-current-user') console.log(fs.existsSync(path('user-switch')) ? '11' : '10')
if (args[2] === 'install') {
  fs.writeFileSync(path('installedContent'), fs.readFileSync(cmd))
  fs.appendFileSync(path('installs'), JSON.stringify(args) + '\n')
  if (fs.existsSync(path('slow-install'))) await new Promise((resolve) => setTimeout(resolve, 3500))
  console.log(cmd.endsWith('bad.apk') ? 'Failure [Invalid APK]' : 'Success')
}
if (cmd.includes('dumpsys window displays')) console.log('Display: mDisplayId=0 cur=1080x2160 mRotation=0')
if (cmd.includes('dev.hitools.device.Layout'))
  console.log(
    '<hierarchy rotation="0"><node bounds="[108,216][972,1944]" class="android.widget.FrameLayout" /></hierarchy>'
  )
if (cmd.includes('__CPU_END__'))
  console.log('100.0 40.0\nMemTotal: 1000000\nMemAvailable: 400000\ncpu 1 0 2 7\n__CPU_END__\ncpu 3 0 4 13')

if (cmd.includes('dev.hitools.device.Record ')) {
  fs.writeFileSync(path('separate-encoder'), '1')
  if (cmd.startsWith('echo; ')) process.stdout.write('\n')
  process.stdout.write('READY 300 150\n')
  process.stdin.once('data', () => {
    const bytes = fs.readFileSync(path('movie.mp4'))
    process.stdout.write('MP4 ' + bytes.length + '\n')
    process.stdout.write(bytes)
    process.stdin.destroy()
  })
}
if (cmd.includes('com.genymobile.scrcpy.Server')) {
  if (other && !args.includes('exec-out')) throw Error('旧设备应使用 exec-out')
  fs.writeFileSync(path(other ? 'other-cmd' : 'cmd'), cmd)
  fs.appendFileSync(path('starts'), args[1])
  const port = Number(fs.readFileSync(path('scrcpy_' + cmd.match(/scid=([0-9a-f]+)/)[1])))
  fs.appendFileSync(path('attempts'), cmd + '\n')
  if (fs.existsSync(path('audio-fatal')) && cmd.includes('audio=true')) {
    console.error('Could not create default audio encoder for aac')
    console.error('Audio encoding error: java.io.IOException')
    process.exit(1)
  }
  if (fs.existsSync(path('verbose-failure')) && !cmd.includes('max_size=720 ')) {
    console.error('Capture/encoding error: android.media.MediaCodec$CodecException: invalid size')
    console.error('    at android.media.MediaCodec.native_configure(Native Method)\n'.repeat(50))
    process.exit(1)
  }
  if (fs.existsSync(path('encoder-fail')) && !cmd.includes('max_size=720 ')) {
    console.log('Capture/encoding error: android.media.MediaCodec$CodecException: invalid size')
    process.exit(1)
  }
  if (other && fs.existsSync(path('blocked-legacy'))) {
    // A legacy exec-out command is running but never opens the sockets.
    await new Promise((resolve) => setTimeout(resolve, 30000))
    process.exit(1)
  }
  if (slowLegacy) await new Promise((resolve) => setTimeout(resolve, 8000))
  const failAudio = cmd.includes('audio=true') && fs.existsSync(path('fail-audio-init'))
  const fault = failAudio && fs.readFileSync(path('fail-audio-init'), 'utf8')
  if (fault === 'connection') {
    console.error('Could not create default audio encoder for aac')
    await new Promise((resolve) => setTimeout(resolve, 30000))
    process.exit(1)
  }
  const start = performance.now()
  const timestamp = () => BigInt(Math.round((performance.now() - start) * 1000))
  const video = net.connect(port, '127.0.0.1', () => {
    if (cmd.includes('audio=true')) {
      const audio = net.connect(port, '127.0.0.1', () => {
        if (failAudio) {
          audio.write(Buffer.alloc(4))
          if (fault === 'firstFrame') return console.error('Could not create default audio encoder for aac')
          const slow = fault === 'slow'
          if (slow) console.error('Could not create default audio encoder for aac')
          else {
            console.error('android.media.MediaCodec$CodecException: unsupported audio buffer size')
            console.error('    at com.genymobile.scrcpy.audio.AudioEncoder.encode(AudioEncoder.java:233)')
          }
          return setTimeout(() => process.exit(1), slow ? 3500 : 250)
        }
        if (fs.existsSync(path('locked-audio'))) {
          console.error('[server] ERROR: Failed to start audio capture')
          return audio.write(Buffer.alloc(4))
        }
        if (fs.existsSync(path('audio-crash'))) {
          audio.write(Buffer.alloc(4))
          return setTimeout(() => {
            console.error('[server] ERROR: Exception on thread Thread[audio-encoder,5,main]')
            console.error('java.lang.UnsupportedOperationException: Cannot create AudioRecord')
            console.error(
              '    at com.genymobile.scrcpy.audio.AudioDirectCapture.startRecording(AudioDirectCapture.java:97)'
            )
            process.exit(1)
          }, 200)
        }
        if (fs.existsSync(path('late-error'))) {
          audio.write(Buffer.alloc(4))
          return setTimeout(() => {
            video.end()
            control.end()
            setTimeout(() => {
              console.error('[server] ERROR: Audio encoding error: java.io.IOException')
              process.exit(1)
            }, 350)
          }, 200)
        }
        if (fs.existsSync(path('no-audio'))) return audio.end(Buffer.alloc(4))
        const aac = cmd.includes('audio_codec=aac')
        if (aac) {
          audio.write(Buffer.from('0061', 'hex'))
          audio.write(Buffer.from('61638000000000000000000000021190', 'hex'))
        } else audio.write('opus')
        const packet = Buffer.from(
          aac ? '000000000000000000000006211004608c1c' : '000000000000000000000003f8fffe',
          'hex'
        )
        const interval = setInterval(
          () => {
            if (fs.existsSync(path('stall'))) return
            packet.writeBigUInt64BE(timestamp())
            audio.write(packet)
          },
          aac ? 21 : 20
        )
        audio.once('close', () => clearInterval(interval))
      })
    }
    const control = new net.Socket()
    const stress = fs.existsSync(path('stress'))
    setTimeout(() => control.connect(port, '127.0.0.1'), stress ? 700 : 0)
    control.on('data', (data) => {
      fs.appendFileSync(path(other ? 'other-control' : 'control'), data)
      if (cmd.includes('clipboard_autosync=true') && fs.existsSync(path('clipboard'))) {
        const text = fs.readFileSync(path('clipboard'))
        fs.unlinkSync(path('clipboard'))
        const meta = Buffer.alloc(5)
        meta.writeUInt32BE(text.length, 1)
        control.write(meta.subarray(0, 2))
        control.write(Buffer.concat([meta.subarray(2), text]))
      }
      if (fs.existsSync(path('video-only-close'))) {
        fs.unlinkSync(path('video-only-close'))
        video.end(() => fs.writeFileSync(path('closed-video'), 'done'))
        return
      }
      if (fs.existsSync(path('disconnect'))) {
        if (fs.existsSync(path('output-error'))) {
          console.error('[server] ERROR: Audio encoding error')
          console.error(
            'java.io.IOException: write failed\n    at com.genymobile.scrcpy.audio.AudioEncoder.outputThread(AudioEncoder.java:127)'
          )
        }
        fs.unlinkSync(path('disconnect'))
        video.end()
        control.end()
      }
      if (fs.existsSync(path('denied')) && data[0] === 0)
        console.log('Injecting input events requires the caller to hold the INJECT_EVENTS permission.')
      if (data[0] === 0 && fs.existsSync(path('multiline-denied'))) {
        console.error('[server] ERROR: Could not invoke method')
        console.error('java.lang.reflect.InvocationTargetException')
        console.error(
          '    at com.genymobile.scrcpy.wrappers.InputManager.injectInputEvent(InputManager.java:51)'
        )
        if (fs.existsSync(path('long-stack'))) {
          console.error(
            '    at com.genymobile.scrcpy.control.Controller.injectKeycode(Controller.java:312)\n'.repeat(24)
          )
          setTimeout(() => console.error('Caused by: java.lang.SecurityException: Permission denied'), 100)
        } else console.error('Caused by: java.lang.SecurityException: Permission denied')
      }
      if (data[0] === 0 && fs.existsSync(path('inject-denied')))
        console.error('java.lang.SecurityException: Injecting to another application requires permission')
      if (data[0] === 0 && fs.existsSync(path('clipboard-denied')))
        console.error('java.lang.SecurityException: Permission denial accessing clipboard')
      if (data[0] === 0 && data[5] === 224 && fs.existsSync(path('wake-frame'))) frame(portrait)
      if (data[0] === 17) frame(portrait)
      if (fs.existsSync(path('rotate'))) {
        fs.unlinkSync(path('rotate'))
        frame(landscape)
      }
    })
    const header = Buffer.alloc(76)
    header.write('Pixel')
    header.write('h264', 64)
    header.writeUInt32BE(160, 68)
    header.writeUInt32BE(320, 72)
    video.write(header.subarray(0, 8))
    video.write(header.subarray(8))
    function packet(flag, hex) {
      const data = Buffer.from(hex, 'hex')
      const meta = Buffer.alloc(12)
      if (flag === 64) meta.writeBigUInt64BE(timestamp())
      meta[0] |= flag
      meta.writeUInt32BE(data.length, 8)
      video.write(Buffer.concat([meta, data]))
    }
    function frame([sps, pps, idr]) {
      packet(128, '00000001' + sps + '00000001' + pps)
      packet(64, '00000001' + idr)
    }
    if (failAudio) return
    if (slowLegacy) return setTimeout(() => frame(portrait), 12000)
    if (fs.existsSync(path('wake-frame'))) return
    if (other && fs.existsSync(path('legacy-fail'))) return video.end()
    if (fs.existsSync(path('no-frame'))) {
      fs.unlinkSync(path('no-frame'))
      return
    }
    if (fs.existsSync(path('hung-video'))) {
      fs.unlinkSync(path('hung-video'))
      console.error('Capture/encoding error: android.media.MediaCodec$CodecException: invalid size')
      return
    }
    frame(portrait)
    if (stress) {
      const frames = setInterval(() => {
        if (video.writable && video.writableLength < 65536) packet(64, '00000001' + portrait[2])
      }, 33)
      video.once('close', () => clearInterval(frames))
    }
  })
}
// A single blue frame encoded with x264 baseline. Replay SPS/PPS + IDR on rotation.
const portrait = [
  '6742c00cd902829b011000000300100000030328f142a480',
  '68cb83cb20',
  '65888404bc4628000cc4c700017d68e00022432727272727272727275d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d78'
]
const landscape = [
  '6742c00cd901415b011000000300100000030328f142a480',
  '68cb83cb20',
  '65888404bc4628000cc4c700017d68e0002243272727272727272727272727272727272727275d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d75d780'
]
