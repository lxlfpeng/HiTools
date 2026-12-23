import {
  AlignJustify,
  ChartNoAxesColumn,
  Braces,
  Camera,
  ImageDown,
  Clock3,
  Code2,
  Columns2,
  Diamond,
  FileDiff,
  FilePenLine,
  Fingerprint,
  Globe,
  Hash,
  KeyRound,
  PackageSearch,
  Palette,
  RectangleEllipsis,
  QrCode,
  Smartphone,
  TextCursorInput,
  type LucideIcon
} from 'lucide-react'
import { lazy, type ComponentType } from 'react'

export const groups = [
  { id: 'data', title: 'JSON 工具' },
  { id: 'dev', title: '开发工具' },
  { id: 'string', title: '文本工具' },
  { id: 'security', title: '哈希工具' },
  { id: 'generate', title: '生成工具' },
  { id: 'android', title: 'Android 工具' }
] as const

export interface Tool {
  id: string
  title: string
  group: (typeof groups)[number]['id']
  summary: string
  keywords: string
  accent: string
  icon: LucideIcon
  sidebarIcon?: LucideIcon
  view: ComponentType
}

export const tools: Tool[] = [
  {
    id: 'json',
    title: 'JSON 格式化',
    group: 'data',
    icon: Braces,
    accent: 'blue',
    summary: '格式化、压缩与树形预览',
    keywords: 'format json pretty minify geshihua 校验 搜索 转义 反转义 节点',
    view: lazy(() => import('./features/Json'))
  },
  {
    id: 'format',
    title: '代码格式化',
    group: 'dev',
    icon: Code2,
    accent: 'green',
    summary: '整理代码缩进与排版',
    keywords: 'format code html xml sql css javascript js yaml yml daima',
    view: lazy(() => import('./features/Code'))
  },
  {
    id: 'http',
    title: 'HTTP 接口测试',
    group: 'dev',
    icon: Globe,
    accent: 'blue',
    summary: '发送请求，检查响应与耗时',
    keywords: 'https api rest 请求头 网络 调试 jiekou get post 参数 鉴权',
    view: lazy(() => import('./features/http/Http'))
  },
  {
    id: 'timestamp',
    title: '时间戳转换',
    group: 'dev',
    icon: Clock3,
    accent: 'orange',
    summary: '时间戳、时区与日期差值',
    keywords: 'time date unix shijianchuo',
    view: lazy(() => import('./features/Timestamp'))
  },
  {
    id: 'color',
    title: '颜色值转换',
    group: 'dev',
    icon: Palette,
    accent: 'pink',
    summary: 'HEX、RGB、HSL、HSV 与 ARGB 互转',
    keywords: 'color yanse 颜色转换 色值 调色板 取色 透明度 RGBA HSLA HSVA CSS Android',
    view: lazy(() => import('./features/color/ColorConverter'))
  },
  {
    id: 'jwt',
    title: 'JWT 解析',
    group: 'dev',
    icon: KeyRound,
    sidebarIcon: Diamond,
    accent: 'purple',
    summary: '令牌解析与字段说明',
    keywords: 'token decode header payload jiexi',
    view: lazy(() => import('./features/Jwt'))
  },
  {
    id: 'exif',
    title: '图片 EXIF 查看',
    group: 'dev',
    icon: Camera,
    accent: 'cyan',
    summary: '查看照片的拍摄设备、时间与地理位置',
    keywords: '照片信息 图片信息 元数据 相机 镜头 光圈 快门 经纬度 定位 GPS ISO photo image jpeg heic',
    view: lazy(() => import('./features/exif/Exif'))
  },
  {
    id: 'compress',
    title: '图片压缩',
    group: 'dev',
    icon: ImageDown,
    accent: 'blue',
    summary: '批量压缩 PNG、JPEG 和 WebP，预览对比',
    keywords: '图片压缩 照片 批量 减色 无损 透明 image compress png jpg jpeg webp',
    view: lazy(() => import('./features/image-compress/Compression'))
  },
  {
    id: 'markdown',
    title: 'Markdown 管理器',
    group: 'string',
    icon: FilePenLine,
    accent: 'blue',
    summary: '智能粘贴、编辑与预览本地文档',
    keywords: 'md markdown 笔记 文档 管理 文件夹 预览 智能粘贴 富文本',
    view: lazy(() => import('./features/markdown/Markdown'))
  },
  {
    id: 'text',
    title: '文本处理',
    group: 'string',
    icon: TextCursorInput,
    sidebarIcon: AlignJustify,
    accent: 'cyan',
    summary: '编解码、去重与文本转换',
    keywords: 'count string lines wenben 大小写 统计 Base64 URL Unicode 命名 标点',
    view: lazy(() => import('./features/Text'))
  },
  {
    id: 'diff',
    title: '内容对比',
    group: 'string',
    icon: FileDiff,
    sidebarIcon: Columns2,
    accent: 'blue',
    summary: '对比文本与 JSON 差异',
    keywords: 'text diff compare duibi 文本对比 文本比较 JSON 对比 JSON对比 JSON比较 差异',
    view: lazy(() => import('./features/Diff'))
  },
  {
    id: 'hash',
    title: '哈希计算',
    group: 'security',
    icon: Hash,
    accent: 'green',
    summary: '计算与校验文本、文件哈希',
    keywords: 'sha-256 sha256 sha512 sha1 md5 haxi 文本哈希 文件哈希 历史记录 校验',
    view: lazy(() => import('./features/Hash'))
  },
  {
    id: 'qr',
    title: '二维码工具',
    group: 'generate',
    icon: QrCode,
    accent: 'cyan',
    summary: '生成二维码，或从图片解码',
    keywords: 'qr qrcode erweima 二维码生成 解码 识别 扫码 解析 网址 链接 文本 图片 PNG SVG 纠错',
    view: lazy(() => import('./features/Qr'))
  },
  {
    id: 'password',
    title: '密码生成器',
    group: 'generate',
    icon: RectangleEllipsis,
    accent: 'purple',
    summary: '生成随机密码、易记密码和 PIN',
    keywords: 'password passphrase pin mima shengcheng 随机 口令 数字密码',
    view: lazy(() => import('./features/Password'))
  },
  {
    id: 'uuid',
    title: 'ID 生成器',
    group: 'generate',
    icon: Fingerprint,
    accent: 'purple',
    summary: '单个或批量生成 UUID、NanoID 等 7 种 ID',
    keywords:
      'uuid生成器 guid random v4 v1 cuid2 ulid snowflake 雪花算法 mongodb objectid 唯一标识符 shengcheng',
    view: lazy(() => import('./features/ids/IdGenerator'))
  },
  {
    id: 'adb',
    title: '设备管理',
    group: 'android',
    icon: Smartphone,
    accent: 'green',
    summary: '管理设备、应用与文件',
    keywords:
      'adb管理 设备连接 无线调试 android 安卓 安装 截图 apk 概览 进程 性能 终端 布局 屏幕 实时投屏 scrcpy 截屏 录屏 MP4 日志 logcat shell',
    view: lazy(() => import('./features/adb/Adb'))
  },
  {
    id: 'apk',
    title: 'APK 分析',
    group: 'android',
    icon: PackageSearch,
    accent: 'green',
    summary: '查看应用信息、SDK、原生库与签名',
    keywords:
      'Android 安装包 apk apks apkm xapk libchecker 组件 权限 证书 so ABI 加固 安全特征 root 反调试 规则管理',
    view: lazy(() => import('./features/apk/Apk'))
  },
  {
    id: 'stats',
    title: '应用统计',
    group: 'android',
    icon: ChartNoAxesColumn,
    accent: 'green',
    summary: '扫描设备应用，查看 SDK 覆盖率和使用列表',
    keywords: 'Android ADB 全设备 批量扫描 SDK 统计 聚合 LibChecker Native 库 权限 加固 安全特征',
    view: lazy(() => import('./features/stats/Stats'))
  }
]

export const lookup = (id: string) => tools.find((tool) => tool.id === id)
export function filterTools(items: Tool[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/)
  return items.filter((tool) => {
    const category = groups.find((group) => group.id === tool.group)!.title
    const full = [tool.title, tool.summary, tool.id, tool.keywords, category].join(' ').toLowerCase()
    return words.every((word) => full.includes(word))
  })
}
