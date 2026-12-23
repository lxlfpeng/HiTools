import { test } from 'node:test'
import assert from 'node:assert/strict'
import { overview } from '../src/main/adb/deviceOverview.ts'

function snapshot(fields, serial = 'review') {
  const { props = '', ...parts } = fields
  return overview(
    [props, ...Object.entries(parts).map(([k, v]) => '__HITOOLS_' + k + '__\n' + v)].join('\r\n'),
    serial
  )
}

test('overview distinguishes wireless targets, hardware identities and debug privileges', () => {
  const data = snapshot(
    {
      props: `[ro.serialno]: [ABC]
[ro.product.device]: [raven]
[ro.product.model]: [Pixel 6 Pro]
[ro.product.cpu.abilist]: [arm64-v8a,armeabi-v7a]
[ro.build.version.security_patch]: [2025-06-05]
[ro.boot.flash.locked]: [1]
[persist.sys.timezone]: [Asia/Shanghai]`,
      global: 'device_name=Test = phone\nadb_enabled=1\nadb_wifi_enabled=0',
      page: '16384',
      uid: '2000',
      su: '/system/xbin/su',
      webview: 'Current WebView package (name, version): (com.example.webview, 123.4.5.6)',
      activity: 'topResumedActivity=ActivityRecord{123 u10 com.example/.MainActivity t5}'
    },
    '192.168.0.2:5555'
  )
  assert.equal(data.序列号, 'ABC')
  assert.equal(data['ADB 标识'], '192.168.0.2:5555')
  assert.equal(data.连接方式, '无线调试')
  assert.equal(data.设备名称, 'Test = phone')
  assert.equal(data.设备代号, 'raven')
  assert.equal(data['支持的 ABI'], 'arm64-v8a, armeabi-v7a')
  assert.equal(data.内存页大小, '16 KB')
  assert.equal(data.安全补丁日期, '2025-06-05')
  assert.equal(data.系统时区, 'Asia/Shanghai')
  assert.equal(data.Bootloader, '已锁定')
  assert.equal(data['ADB Root 模式'], '未开启')
  assert.equal(data['设备 Root 检测'], '检测到 su')
  assert.equal(data.无线调试, '未开启')
  assert.equal(data['WebView 版本'], '123.4.5.6')
  assert.equal(data.前台应用, 'com.example')
  assert.equal(data['当前 Activity'], '.MainActivity')
})

test('overview uses primary display modes, effective density and current orientation', () => {
  const data = snapshot({
    size: 'Physical size: 1440x3120\nOverride size: 1080x2340',
    density: 'Physical density: 560\nOverride density: 400',
    config: 'config: zh-rCN-ldltr-sw432dp-w936dp-h432dp-land-night-400dpi',
    display: `mBaseDisplayInfo=DisplayInfo{displayId 2, mode 1, supportedModes [{id=1, fps=24.0}]}
mBaseDisplayInfo=DisplayInfo{displayId 0, mode 2, supportedModes [{id=1, fps=60.0}, {id=2, fps=120.00001}, {id=3, fps=60.0}]}`,
    gpu: 'GLES: ARM, Mali-G78, OpenGL ES 3.2',
    uid: '0'
  })
  assert.equal(data.物理分辨率, '1440 × 3120 px')
  assert.equal(data.当前分辨率, '1080 × 2340 px')
  assert.equal(data.逻辑分辨率, '936 × 432 dp')
  assert.equal(data.默认屏幕密度, '560 dpi')
  assert.equal(data.当前屏幕密度, '400 dpi')
  assert.equal(data.屏幕方向, '横屏')
  assert.equal(data.屏幕刷新率, '120 Hz')
  assert.equal(data.支持刷新率, '60 / 120 Hz')
  assert.equal(data.深色模式, '已开启')
  assert.equal(data.GPU, 'Mali-G78')
  assert.equal(data['ADB Root 模式'], '已开启')
  assert.equal(data['设备 Root 检测'], '未知')
})

test('overview reports available blocks, charge state and active network without mixing other DNS servers', () => {
  const data = snapshot({
    storage: '/dev/data 10485760 5242880 4194304 50% /data',
    mem: 'MemTotal: 4194304 kB\nMemAvailable: 1048576 kB',
    battery: 'USB powered: true\nstatus: 4\nlevel: 80\nhealth: 2\ntemperature: 304\nvoltage: 4174',
    ip: 'inet 10.0.0.5/24\ninet6 2001:db8::1/64',
    network: `Active default network: 110
NetworkAgentInfo{network{101} ni{MOBILE CONNECTED} DnsAddresses: [ /10.0.0.1 ]}
NetworkAgentInfo{network{110} ni{WIFI CONNECTED} DnsAddresses: [ /192.168.1.1,/2001:db8::2 ]}`,
    wifi: 'Wifi is connected to "Lab Wi-Fi"',
    global: 'http_proxy=:0',
    uptime: '755520.5 0',
    uid: '2000'
  })
  assert.equal(data.内存, '3.0 / 4.0 GiB（75%）')
  assert.equal(data.内部存储, '5.0 / 10.0 GiB（50%）')
  assert.equal(data.剩余存储, '4.0 GiB')
  assert.equal(data.开机时长, '8 天 17 小时 52 分钟')
  assert.equal(data.电池温度, '30.4 °C')
  assert.equal(data.电池电压, '4.17 V')
  assert.equal(data.充电状态, '未充电')
  assert.equal(data.网络类型, 'Wi-Fi')
  assert.equal(data['Wi-Fi 名称'], 'Lab Wi-Fi')
  assert.equal(data['DNS 服务器'], '192.168.1.1, 2001:db8::2')
  assert.equal(data['IPv6 地址'], '2001:db8::1')
  assert.equal(data['HTTP 代理'], '未设置')
})

test('missing OEM fields do not become false debug states, malformed sizes or invalid numbers', () => {
  const data = snapshot(
    {
      uid: '2000',
      size: 'Error: display 0 not found',
      page: 'Permission denied',
      battery: 'level: 0',
      global: 'device_name=null'
    },
    'emulator-5554'
  )
  assert.equal(data.设备类型, '模拟器')
  assert.equal(data.电量, '0%')
  for (const key of [
    '设备名称',
    '默认屏幕密度',
    '屏幕刷新率',
    '当前分辨率',
    'USB 调试',
    '内存',
    '内部存储',
    '开机时长',
    '内存页大小'
  ])
    assert.equal(data[key], '—', key)
  assert.doesNotMatch(JSON.stringify(data), /NaN|undefined|Permission denied/)
  assert.throws(() => overview('', 'review'), /设备信息/)
})

test('overview prefers the top activity and keeps logical size when resource qualifiers are absent', () => {
  const data = snapshot({
    size: 'Physical size: 1440x3120',
    density: 'Physical density: 560',
    config: 'config: en-rUS-land-notnight-560dpi',
    activity:
      'mResumedActivity: ActivityRecord{a u0 dev.other/.Second t2}\ntopResumedActivity=ActivityRecord{b u0 dev.front/.Main t1}',
    uid: '2000'
  })
  assert.equal(data.前台应用, 'dev.front')
  assert.equal(data['当前 Activity'], '.Main')
  assert.equal(data.逻辑分辨率, '891 × 411 dp')
  assert.equal(data.深色模式, '未开启')
})

test('overview reads quick settings separately from the effective display theme', () => {
  const data = snapshot({
    uid: '2000',
    user: '10',
    props: '[debug.layout]: [true]',
    system: 'show_touches=0\npointer_location=1\naccelerometer_rotation=1\nscreen_off_timeout=45000',
    night: 'Night mode: auto',
    config: 'config: en-rUS-land-night-560dpi'
  })
  assert.deepEqual(data.quick, {
    show_touches: '0',
    pointer_location: '1',
    'debug.layout': '1',
    accelerometer_rotation: '1',
    screen_off_timeout: '45000',
    night: 'auto'
  })
  assert.equal(data.深色模式, '已开启')
  const defaults = snapshot({ uid: '2000', props: '[ro.product.model]: [Phone]', system: 'font_scale=1.0' })
  for (const key of ['show_touches', 'pointer_location', 'debug.layout'])
    assert.equal(defaults.quick[key], '0')
  const invalid = snapshot({
    uid: '2000',
    props: '[debug.layout]: [unknown]',
    system: 'pointer_location=invalid\nshow_touches=-1\nscreen_off_timeout=abc\naccelerometer_rotation=2',
    night: 'Permission denied'
  })
  for (const key of Object.keys(data.quick)) assert.equal(invalid.quick[key], undefined)
  assert.equal(snapshot({ uid: '2000' }).quick.show_touches, undefined)
})
