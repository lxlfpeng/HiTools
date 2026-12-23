export const overviewGroups = [
  {
    title: '设备信息',
    keys: [
      '序列号',
      '设备名称',
      '品牌',
      '制造商',
      '型号',
      '设备代号',
      '产品名称',
      '设备类型',
      '连接方式',
      'ADB 标识'
    ]
  },
  {
    title: '系统信息',
    keys: [
      'Android 版本',
      'API 级别',
      '系统版本号',
      '安全补丁日期',
      '构建类型',
      '系统语言',
      '系统时区',
      '内核版本',
      '系统指纹',
      '开机时长'
    ]
  },
  {
    title: '硬件与存储',
    keys: [
      '处理器',
      'GPU',
      'CPU 架构',
      '支持的 ABI',
      'CPU 核心数',
      '内核架构',
      '系统位数',
      '内存页大小',
      '内存',
      '内部存储',
      '剩余存储'
    ]
  },
  {
    title: '显示信息',
    keys: [
      '物理分辨率',
      '当前分辨率',
      '逻辑分辨率',
      '默认屏幕密度',
      '当前屏幕密度',
      '屏幕刷新率',
      '支持刷新率',
      '屏幕方向',
      '字体缩放',
      '深色模式',
      '导航方式'
    ]
  },
  {
    title: '电池与网络',
    keys: [
      '电量',
      '充电状态',
      '电池温度',
      '电池电压',
      '电池健康状态',
      '电池技术',
      '网络类型',
      'Wi-Fi 名称',
      'IP 地址',
      'IPv6 地址',
      'HTTP 代理',
      'DNS 服务器'
    ]
  },
  {
    title: '开发与调试',
    keys: [
      'ADB 连接状态',
      'ADB Root 模式',
      '设备 Root 检测',
      'Bootloader',
      'SELinux',
      '开发者选项',
      'USB 调试',
      '无线调试',
      '当前用户',
      'WebView 版本',
      '前台应用',
      '当前 Activity'
    ]
  }
] as const

export type OverviewField = (typeof overviewGroups)[number]['keys'][number]
export const sleepTimeouts = [15000, 30000, 60000, 120000, 300000, 600000, 900000, 1800000, 3600000] as const
export type QuickSetting =
  | 'show_touches'
  | 'pointer_location'
  | 'debug.layout'
  | 'accelerometer_rotation'
  | 'night'
  | 'screen_off_timeout'
export type QuickSettings = Partial<Record<QuickSetting, string>>

export type DeviceOverview = Record<OverviewField, string> & {
  adbUid: string
  quick: QuickSettings
  usage: Partial<Record<'内存' | '内部存储', number>>
}
