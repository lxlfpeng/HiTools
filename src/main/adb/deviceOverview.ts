import { sleepTimeouts, type DeviceOverview, type QuickSettings } from '../../shared/adbOverview.ts'
import { metrics } from './protocol.ts'

// Keep this a single read-only shell request. Filter service dumps on the device and
// delimit each result so unsupported commands cannot shift the following values.
const probes = {
  size: 'wm size',
  density: 'wm density',
  global:
    "settings list global | grep -E '^(device_name|development_settings_enabled|adb_enabled|adb_wifi_enabled|http_proxy)='",
  system:
    "settings --user current list system | grep -E '^(font_scale|system_locales|show_touches|pointer_location|accelerometer_rotation|screen_off_timeout)='",
  night: 'cmd uimode night',
  navigation: 'settings --user current get secure navigation_mode',
  config: "cmd activity get-config | grep '^config:'",
  display: "dumpsys -t 2 display | grep -E 'mBaseDisplayInfo=DisplayInfo.*displayId 0,'",
  gpu: "dumpsys -t 2 SurfaceFlinger | grep 'GLES:'",
  kernel: 'uname -r',
  arch: 'uname -m',
  cores: 'getconf _NPROCESSORS_ONLN',
  page: 'getconf PAGE_SIZE',
  storage: 'df -k /data | tail -1',
  ip: 'ip -o addr show scope global',
  network: "dumpsys -t 2 connectivity | grep -E 'Active default network:|NetworkAgentInfo.*DnsAddresses:'",
  wifi: "cmd wifi status | grep -m1 'Wifi is connected to '",
  mem: 'cat /proc/meminfo',
  battery: 'dumpsys -t 2 battery',
  uptime: 'cat /proc/uptime',
  user: 'am get-current-user',
  selinux: 'getenforce',
  su: 'command -v su',
  webview: "dumpsys -t 2 webviewupdate | grep 'Current WebView package'",
  activity:
    "dumpsys -t 2 activity activities | grep -E 'topResumedActivity|mResumedActivity|ResumedActivity:'",
  uid: 'id -u'
}
export const overviewCommand = [
  'getprop',
  ...Object.entries(probes).map(([key, command]) => 'echo __HITOOLS_' + key + '__; ' + command)
].join('; ')

const missing = '—'
const enabled = (value?: string) => (value === '1' ? '已开启' : value === '0' ? '未开启' : missing)
const digits = (value: string) => (/^\d+$/.test(value) ? value : '')
const gb = (kb: number) => (kb / 1048576).toFixed(1)

function duration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return missing
  const days = Math.floor(seconds / 86400)
  return (
    (days ? days + ' 天 ' : '') +
    Math.floor((seconds / 3600) % 24) +
    ' 小时 ' +
    Math.floor((seconds / 60) % 60) +
    ' 分钟'
  )
}

function displayInfo(size: string, density: string, config: string, display: string) {
  const sizes = Array.from(size.matchAll(/^(?:Physical size: |Override size: )?(\d+)x(\d+)$/gm), (m) => [
    Number(m[1]),
    Number(m[2])
  ])
  const densities = Array.from(density.matchAll(/^(?:Physical density: |Override density: )?(\d+)$/gm), (m) =>
    Number(m[1])
  )
  const pixels = sizes.at(-1)
  const dpi = densities.at(-1)
  const landscape = config.includes('-land-')
  const dp = config.match(/-w(\d+)dp-h(\d+)dp\b/)
  let logical = dp ? dp[1] + ' × ' + dp[2] + ' dp' : missing
  if (!dp && pixels && dpi) {
    const dimensions = pixels.map((px) => Math.round((px * 160) / dpi))
    if (
      (landscape && dimensions[0] < dimensions[1]) ||
      (config.includes('-port-') && dimensions[0] > dimensions[1])
    )
      dimensions.reverse()
    logical = dimensions.join(' × ') + ' dp'
  }
  const screen = display.split('\n').find((line) => /\bdisplayId 0,/.test(line)) || ''
  const active = screen.match(/\bmode (\d+),/)?.[1]
  const modes = Array.from(screen.matchAll(/\{id=(\d+),[^{}]*?\bfps=([\d.]+)/g), (m) => ({
    id: m[1],
    rate: Math.round(Number(m[2]) * 100) / 100
  })).filter((mode) => mode.rate > 0)
  const rates = [...new Set(modes.map((m) => m.rate))].sort((a, b) => a - b)
  const current = modes.find((m) => m.id === active)?.rate
  return {
    物理分辨率: sizes[0] ? sizes[0].join(' × ') + ' px' : missing,
    当前分辨率: pixels ? pixels.join(' × ') + ' px' : missing,
    逻辑分辨率: logical,
    默认屏幕密度: densities[0] ? densities[0] + ' dpi' : missing,
    当前屏幕密度: dpi ? dpi + ' dpi' : missing,
    屏幕刷新率: current ? current + ' Hz' : missing,
    支持刷新率: rates.length ? rates.join(' / ') + ' Hz' : missing,
    屏幕方向: landscape ? '横屏' : config.includes('-port-') ? '竖屏' : missing,
    深色模式: config.includes('-night-') ? '已开启' : config.includes('-notnight-') ? '未开启' : missing
  }
}

function networkInfo(network: string, ip: string, wifi: string, proxy?: string) {
  const id = network.match(/Active default network:\s*(\d+)/)?.[1]
  const active = id && network.split('\n').find((line) => line.includes('network{' + id + '}'))
  const transport = active?.match(/Transports: ([A-Z_]+)/)?.[1] || active?.match(/ni\{([A-Z_]+)/)?.[1]
  const types: Record<string, string> = {
    WIFI: 'Wi-Fi',
    MOBILE: '移动网络',
    CELLULAR: '移动网络',
    ETHERNET: '以太网',
    VPN: 'VPN',
    BLUETOOTH: '蓝牙'
  }
  const dns = active?.match(/DnsAddresses:\s*\[([^\]]+)\]/)?.[1].match(/[\da-f.:]+/gi)
  const ssid = wifi.match(/Wifi is connected to "(.+)"/)?.[1]
  return {
    网络类型: (transport && types[transport]) || missing,
    'Wi-Fi 名称': ssid && ssid !== '<unknown ssid>' ? ssid : missing,
    'IP 地址': Array.from(ip.matchAll(/\binet ([\d.]+)/g), (m) => m[1]).join(', ') || missing,
    'IPv6 地址': Array.from(ip.matchAll(/\binet6 ([\da-f:]+)/gi), (m) => m[1]).join(', ') || missing,
    'HTTP 代理': proxy === ':0' || proxy === '' ? '未设置' : proxy || missing,
    'DNS 服务器': dns?.join(', ') || missing
  }
}

function batteryInfo(battery: string) {
  const status = battery.match(/^\s*status:\s*(\d+)/m)?.[1]
  const health = battery.match(/^\s*health:\s*(\d+)/m)?.[1]
  const supply = battery.match(/^\s*(USB|AC|Wireless|Dock) powered: true/m)?.[1]
  const sources: Record<string, string> = { USB: 'USB ', AC: '交流', Wireless: '无线', Dock: '底座' }
  const states: Record<string, string> = {
    2: (sources[supply || ''] || '') + '充电中',
    3: '放电中',
    4: '未充电',
    5: '已充满'
  }
  const conditions: Record<string, string> = {
    2: '良好',
    3: '过热',
    4: '失效',
    5: '过压',
    6: '故障',
    7: '过冷'
  }
  return {
    充电状态: states[status || ''] || missing,
    电池健康状态: conditions[health || ''] || missing,
    电池技术: battery.match(/^\s*technology: (.+)$/m)?.[1] || missing
  }
}

function deviceType(emulator: boolean, characteristics: string) {
  if (emulator) return '模拟器'
  const types: Record<string, string> = { tablet: '平板', watch: '手表', tv: '电视', automotive: '车载设备' }
  return (
    characteristics
      .split(',')
      .map((type) => types[type])
      .find(Boolean) || (characteristics ? '手机' : missing)
  )
}

function nightMode(text: string) {
  return text
    .match(/^Night mode:\s*(yes|no|auto|custom_schedule|custom_bedtime|custom)$/im)?.[1]
    ?.toLowerCase()
}

function layoutFlag(value: string) {
  if (/^(true|1|on|yes)$/i.test(value)) return '1'
  if (/^(false|0|off|no)$/i.test(value)) return '0'
}

function readQuickSettings(
  settings: Map<string, string>,
  properties: Map<string, string>,
  night: string
): QuickSettings {
  const flag = (value?: string) => (value === '1' || value === '0' ? value : undefined)
  // Android omits untouched developer switches. Only default to off after a successful read.
  const off = settings.has('font_scale') || settings.has('screen_off_timeout') ? '0' : undefined
  const layout = properties.get('debug.layout') ?? (properties.size ? 'false' : '')
  const timeout = settings.get('screen_off_timeout') || ''
  return {
    show_touches: flag(settings.get('show_touches') ?? off),
    pointer_location: flag(settings.get('pointer_location') ?? off),
    'debug.layout': layoutFlag(layout),
    accelerometer_rotation: flag(settings.get('accelerometer_rotation')),
    screen_off_timeout: /^\d+$/.test(timeout) && Number.isSafeInteger(+timeout) ? timeout : undefined,
    night: nightMode(night)
  }
}

export async function changeQuickSetting(
  key: string,
  value: string,
  user: string,
  shell: (command: string) => Promise<string>
) {
  if (!/^\d+$/.test(user)) throw Error('无法确认 Android 用户，请刷新概览')
  let command: string
  switch (key) {
    case 'night':
      if (!['yes', 'no'].includes(value)) throw Error('无效的深色模式')
      command = 'cmd uimode night ' + value + ' >/dev/null && cmd uimode night'
      break
    case 'debug.layout':
      if (!['0', '1'].includes(value)) throw Error('无效的布局边界开关')
      // Notify running apps of the property change via IBinder.SYSPROPS_TRANSACTION.
      command =
        'setprop debug.layout ' +
        (value === '1' ? 'true' : 'false') +
        ' && { service call activity 1599295570 >/dev/null 2>&1; getprop debug.layout; }'
      break
    case 'screen_off_timeout':
    case 'show_touches':
    case 'pointer_location':
    case 'accelerometer_rotation': {
      const valid =
        key === 'screen_off_timeout'
          ? sleepTimeouts.some((ms) => String(ms) === value)
          : ['0', '1'].includes(value)
      if (!valid) throw Error('无效的设备设置值')
      const settings = 'settings --user ' + user
      command = settings + ' put system ' + key + ' ' + value + ' && ' + settings + ' get system ' + key
      break
    }
    default:
      throw Error('不支持的设备设置')
  }
  const result = await shell(command).catch((error) => {
    if (/permission|securityexception|not allowed|denied|failed to set property/i.test(String(error)))
      throw Error('设备拒绝修改，请检查调试权限或系统限制')
    throw error
  })
  const actual = key === 'night' ? nightMode(result) : key === 'debug.layout' ? layoutFlag(result) : result
  if (actual !== value) throw Error('设置未生效，请刷新概览并检查设备限制')
  return actual
}

export function overview(data: string, serial: string): DeviceOverview {
  const [props, ...sections] = data.replace(/\r/g, '').split(/^__HITOOLS_([a-z]+)__$/m)
  const results = new Map<string, string>()
  for (let i = 0; i < sections.length; i += 2) results.set(sections[i], sections[i + 1].trim())
  const read = (key: keyof typeof probes) => results.get(key) || ''
  const uid = digits(read('uid'))
  if (!uid) throw Error('未能读取完整的设备信息')
  const properties = new Map(Array.from(props.matchAll(/^\[(.+?)\]: \[(.*)\]$/gm), (m) => [m[1], m[2]]))
  const prop = (key: string) => properties.get('ro.' + key) || missing
  const settings = new Map(
    Array.from((read('global') + '\n' + read('system')).matchAll(/^([\w.]+)=(?!null$)(.*)$/gm), (m) => [
      m[1],
      m[2]
    ])
  )
  const emulator = /^emulator-/.test(serial) || prop('kernel.qemu') === '1' || prop('boot.qemu') === '1'
  const wireless = /:\d+$|_adb-tls-connect\._tcp/.test(serial)
  const locked = properties.get('ro.boot.flash.locked')
  const abi = properties.get('ro.product.cpu.abilist') || properties.get('ro.product.cpu.abi') || ''
  const battery = read('battery')
  const sample = metrics([read('uptime') || 'unknown', read('mem'), battery].join('\n'))
  const storage = read('storage').split(/\s+/).map(Number)
  const usage: DeviceOverview['usage'] = {}
  function capacity(key: keyof typeof usage, used: number, total: number) {
    if (!(total > 0 && used >= 0 && used <= total)) return missing
    usage[key] = Math.round((100 * used) / total)
    return gb(used) + ' / ' + gb(total) + ' GiB（' + usage[key] + '%）'
  }
  const activities = read('activity')
  const activity =
    activities.match(/topResumedActivity.*?\s([\w.]+)\/([\w.$]+)/) ||
    activities.match(/\s([\w.]+)\/([\w.$]+)/)
  const scale = settings.get('font_scale') || ''
  const navigation: Record<string, string> = { 0: '三键导航', 1: '双键导航', 2: '全面屏手势' }
  const pageSize = Number(digits(read('page')))
  const cores = digits(read('cores'))
  return {
    adbUid: uid,
    quick: readQuickSettings(settings, properties, read('night')),
    usage,
    序列号:
      properties.get('ro.serialno') || properties.get('ro.boot.serialno') || (wireless ? missing : serial),
    设备名称: settings.get('device_name') || missing,
    品牌: prop('product.brand'),
    制造商: prop('product.manufacturer'),
    型号: prop('product.model'),
    设备代号: prop('product.device'),
    产品名称: prop('product.name'),
    设备类型: deviceType(emulator, properties.get('ro.build.characteristics') || ''),
    连接方式: wireless ? '无线调试' : emulator ? '本地模拟器' : 'USB',
    'ADB 标识': serial,
    'Android 版本': prop('build.version.release'),
    'API 级别': prop('build.version.sdk'),
    系统版本号: properties.get('ro.build.display.id') || prop('build.id'),
    安全补丁日期: prop('build.version.security_patch'),
    构建类型: prop('build.type'),
    系统语言:
      settings.get('system_locales')?.split(',')[0] || properties.get('persist.sys.locale') || missing,
    系统时区: properties.get('persist.sys.timezone') || missing,
    内核版本: read('kernel') || missing,
    系统指纹: prop('build.fingerprint'),
    开机时长: duration(sample.uptime),
    处理器: properties.get('ro.soc.model') || prop('hardware'),
    GPU: read('gpu').match(/GLES:\s*[^,]+,\s*([^,]+)/)?.[1] || missing,
    'CPU 架构': prop('product.cpu.abi'),
    '支持的 ABI': abi.replace(/,\s*/g, ', ') || missing,
    'CPU 核心数': cores ? cores + ' 核' : missing,
    内核架构: read('arch') || missing,
    系统位数: abi ? (abi.includes('64') ? '64 位' : '32 位') : missing,
    内存页大小: pageSize ? pageSize / 1024 + ' KB' : missing,
    内存: capacity('内存', sample.used, sample.total),
    内部存储: capacity('内部存储', storage[2], storage[1]),
    剩余存储: storage[3] >= 0 && storage[3] <= storage[1] ? gb(storage[3]) + ' GiB' : missing,
    ...displayInfo(read('size'), read('density'), read('config'), read('display')),
    字体缩放: /^\d+(\.\d+)?$/.test(scale) ? scale : missing,
    导航方式: navigation[read('navigation')] || missing,
    电量: Number.isFinite(sample.level) ? sample.level + '%' : missing,
    电池温度: Number.isFinite(sample.temperature) ? sample.temperature + ' °C' : missing,
    电池电压: Number.isFinite(sample.voltage) ? sample.voltage.toFixed(2) + ' V' : missing,
    ...batteryInfo(battery),
    ...networkInfo(read('network'), read('ip'), read('wifi'), settings.get('http_proxy')),
    'ADB 连接状态': '已连接',
    'ADB Root 模式': uid === '0' ? '已开启' : '未开启',
    '设备 Root 检测': read('su').endsWith('/su') ? '检测到 su' : '未知',
    Bootloader: locked === '1' ? '已锁定' : locked === '0' ? '已解锁' : missing,
    SELinux: /^(Enforcing|Permissive|Disabled)$/i.test(read('selinux')) ? read('selinux') : missing,
    开发者选项: enabled(settings.get('development_settings_enabled')),
    'USB 调试': enabled(settings.get('adb_enabled')),
    无线调试: enabled(settings.get('adb_wifi_enabled')),
    当前用户: digits(read('user')) || missing,
    'WebView 版本':
      read('webview').match(/Current WebView package.*?:\s*\([^,]+,\s*([^)]+)\)/)?.[1] || missing,
    前台应用: activity?.[1] || missing,
    '当前 Activity': activity?.[2] || missing
  }
}
