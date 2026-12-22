import { declarationNotes, platformNotes } from './permissions/platform.ts'
import { vendorPermissions } from './permissions/vendor.ts'
import { healthPermissions } from './permissions/health.ts'
import { androidPermissions } from './permissionData.ts'

// Supplemental entries and version-specific notes take precedence over platform strings.
const supplement: Record<string, [string, string, number]> = {
  ...platformNotes,
  ...healthPermissions,
  FLASHLIGHT: ['控制闪光灯', '旧版手电筒权限，用于控制相机闪光灯。实际访问方式取决于系统版本。', 0],
  USE_CREDENTIALS: ['使用账号凭据', '旧版账号权限，曾用于请求账号的身份验证令牌。', 0],
  AUTHENTICATE_ACCOUNTS: ['管理账号认证', '旧版账号权限，曾用于管理账号认证服务。', 0],
  BLUETOOTH_PRIVILEGED: ['特权蓝牙操作', '受信任的系统组件可执行受限蓝牙操作，例如无需用户确认即可配对。', 2],
  WRITE_MEDIA_STORAGE: [
    '写入媒体存储',
    '系统受限的媒体存储写入权限，与应用保存自己的照片和视频所需的权限不同。',
    2
  ],
  CLEAR_APP_CACHE: ['清理应用缓存', '允许受信任的系统组件清理应用缓存，释放存储空间。', 2],
  START_ACTIVITIES_FROM_BACKGROUND: ['从后台启动界面', '允许符合系统条件的应用从后台打开新界面。', 2],
  START_FOREGROUND_SERVICES_FROM_BACKGROUND: [
    '从后台启动前台服务',
    '允许符合系统条件的应用在后台启动前台服务。',
    2
  ],
  RUN_USER_INITIATED_JOBS: [
    '运行用户发起的任务',
    '用于调度由用户主动发起的数据传输任务，例如上传或下载文件。',
    0
  ],
  CREDENTIAL_MANAGER_QUERY_CANDIDATE_CREDENTIALS: [
    '查询候选凭据',
    '允许通过凭据管理器查询可供选择的登录凭据。',
    0
  ],
  ACCESS_ADSERVICES_AD_ID: [
    '读取广告标识符',
    '允许通过 Android 广告服务请求广告 ID，结果受系统设置限制。',
    0
  ],
  ACCESS_ADSERVICES_ATTRIBUTION: [
    '广告归因',
    '允许通过 Android 广告服务衡量广告展示或点击与后续转化之间的关系。',
    0
  ],
  ACCESS_ADSERVICES_TOPICS: ['广告兴趣主题', '允许通过 Android 广告服务查询兴趣主题，用于选择相关广告。', 0],
  ACCESS_ADSERVICES_CUSTOM_AUDIENCE: [
    '自定义广告受众',
    '允许通过 Android 广告服务管理自定义受众，用于选择广告。',
    0
  ],
  INTERNET: ['访问互联网', '允许应用建立网络连接，常用于加载在线内容、同步数据或上传文件。', 0],
  ACCESS_FINE_LOCATION: [
    '精确定位',
    '可通过 GPS、Wi-Fi 等获取精确位置。实际精度取决于用户选择和设备设置。',
    1
  ],
  ACCESS_COARSE_LOCATION: ['大致定位', '通过网络等信息获取大致位置，常用于附近推荐和本地天气。', 1],
  READ_EXTERNAL_STORAGE: [
    '读取共享存储',
    '旧版共享存储读取权限。面向 Android 13 及以上的应用需按媒体类型申请相应权限。',
    1
  ],
  WRITE_EXTERNAL_STORAGE: [
    '写入共享存储',
    '旧版共享存储写入权限。面向 Android 11 及以上的应用无法再通过它获得额外写入能力。',
    1
  ],
  GET_TASKS: ['查询近期任务', '旧版任务列表接口，现代 Android 会限制可见范围。', 0],
  ACCEPT_HANDOVER: ['接管通话', '允许应用接续由其他应用发起的通话。', 1],
  MANAGE_EXTERNAL_STORAGE: [
    '管理所有文件',
    '可广泛访问共享存储中的文件，包括其他应用创建的文件，仍受系统目录隔离限制。',
    2
  ],
  PACKAGE_USAGE_STATS: ['查看使用情况', '可查询其他应用的使用时间和前后台活动等统计信息。', 2],
  WRITE_SECURE_SETTINGS: ['写入安全设置', '可修改受保护的 Android 系统设置，通常仅供系统组件使用。', 2],
  READ_PRIVILEGED_PHONE_STATE: ['读取受限电话状态', '可访问受保护的设备或电话标识信息。', 2],
  MODIFY_PHONE_STATE: ['修改电话状态', '可控制电话功能或修改电话服务状态。', 2],
  READ_LOGS: ['读取系统日志', '可访问系统日志，其中可能包含其他应用的运行信息。', 2],
  INSTALL_PACKAGES: ['安装软件包', '允许系统授权的安装程序安装应用。', 2],
  DELETE_PACKAGES: ['卸载软件包', '允许系统授权的组件卸载应用。', 2],
  REBOOT: ['重启设备', '允许受信任的系统组件请求重启设备。', 2],
  DUMP: ['读取系统诊断信息', '允许获取系统服务的诊断状态，可能包含敏感数据。', 2],
  INTERACT_ACROSS_USERS: ['跨用户交互', '允许在受限制的范围内与其他 Android 用户的组件交互。', 2],
  INTERACT_ACROSS_USERS_FULL: ['完整跨用户交互', '允许跨 Android 用户访问组件和服务。', 2],
  MANAGE_USERS: ['管理设备用户', '允许管理 Android 用户及其配置。', 2],
  ACCESS_NOTIFICATION_POLICY: ['管理勿扰策略', '允许读取或调整勿扰模式和通知策略，受系统设置限制。', 0],
  BIND_ACCESSIBILITY_SERVICE: [
    '绑定无障碍服务',
    '通常用于限制只有系统可绑定该服务。声明此项无法证明无障碍服务已经启用。',
    2
  ],
  BIND_NOTIFICATION_LISTENER_SERVICE: [
    '绑定通知监听服务',
    '限制通知监听服务的绑定方，实际读取通知还取决于系统授权。',
    2
  ],
  BIND_VPN_SERVICE: ['绑定 VPN 服务', '限制 VPN 服务的绑定方，不能据此判断应用已经建立 VPN 连接。', 2],
  MANAGE_ACCOUNTS: ['管理账号', '旧版账号管理权限，实际可操作的账号取决于系统版本和账号提供方。', 0],
  MOUNT_UNMOUNT_FILESYSTEMS: ['挂载或卸载文件系统', '可请求系统挂载或卸载存储卷。', 2],
  READ_DEVICE_CONFIG: ['读取设备配置', '读取受限的系统功能和服务配置项。', 2],
  CHANGE_CONFIGURATION: ['修改系统配置', '可更改语言等系统级配置。', 2],
  BATTERY_STATS: ['读取电量统计', '可查询系统记录的耗电情况。', 2],
  DETECT_SCREEN_RECORDING: ['检测录屏状态', '允许应用获知其界面是否出现在屏幕录制中。', 0]
}
const special = new Set([
  'SYSTEM_ALERT_WINDOW',
  'WRITE_SETTINGS',
  'MANAGE_EXTERNAL_STORAGE',
  'PACKAGE_USAGE_STATS',
  'REQUEST_INSTALL_PACKAGES',
  'SCHEDULE_EXACT_ALARM',
  'ACCESS_NOTIFICATION_POLICY',
  'USE_FULL_SCREEN_INTENT'
])
const mediumImpact = new Set([
  'SCHEDULE_EXACT_ALARM',
  'ACCESS_NOTIFICATION_POLICY',
  'USE_FULL_SCREEN_INTENT',
  'POST_NOTIFICATIONS',
  'POST_PROMOTED_NOTIFICATIONS',
  'ACCESS_COARSE_LOCATION',
  'BLUETOOTH_ADVERTISE',
  'BLUETOOTH_CONNECT',
  'CHANGE_WIFI_STATE',
  'SET_ANIMATION_SCALE',
  'SET_TIME_ZONE',
  'HIDE_NON_SYSTEM_OVERLAY_WINDOWS',
  'MANAGE_ACCOUNTS',
  'SUBSCRIBED_FEEDS_READ',
  'SUBSCRIBED_FEEDS_WRITE',
  'ENFORCE_UPDATE_OWNERSHIP',
  'ACCESS_ADSERVICES_AD_ID',
  'ACCESS_ADSERVICES_ATTRIBUTION',
  'ACCESS_ADSERVICES_TOPICS',
  'ACCESS_ADSERVICES_CUSTOM_AUDIENCE',
  'CREDENTIAL_MANAGER_QUERY_CANDIDATE_CREDENTIALS',
  'AUTHENTICATE_ACCOUNTS',
  'USE_CREDENTIALS',
  'QUERY_ALL_PACKAGES',
  'REQUEST_DELETE_PACKAGES',
  'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'USE_EXACT_ALARM',
  'USE_BIOMETRIC',
  'USE_FINGERPRINT',
  'BLUETOOTH_ADMIN',
  'GET_TASKS',
  'KILL_BACKGROUND_PROCESSES'
])

const framework = new Map(Object.entries(androidPermissions))
for (const [key, value] of Object.entries(supplement)) framework.set('android.permission.' + key, value)
// The SDK also declares permissions outside android.permission.*.
framework.set('com.android.launcher.permission.INSTALL_SHORTCUT', [
  '添加桌面快捷方式',
  '旧版桌面快捷方式接口。现代 Android 通常通过系统请求用户固定快捷方式。',
  0
])
framework.set('com.android.launcher.permission.UNINSTALL_SHORTCUT', [
  '移除桌面快捷方式',
  '请求移除已有桌面快捷方式，实际支持情况取决于桌面版本。',
  0
])
export const permissionIds = new Set([...framework.keys(), ...vendorPermissions.keys()])
export function permissionInfo(id: string) {
  const entry = framework.get(id)
  const service = !entry && vendorPermissions.get(id)
  if (service) {
    const [name, description, risk] = service
    return { name, description, risk, protection: '厂商或服务定义' }
  }
  const key = id.startsWith('android.permission.') ? id.slice('android.permission.'.length) : ''
  const note = declarationNotes.get(key)
  if (note) return { name: note[0], description: note[1], risk: '未知', protection: '非标准声明' }
  if (!entry)
    return {
      name: key ? '未收录的系统权限' : '第三方或自定义权限',
      description: '本地字典暂无说明。请结合权限定义方及适用的系统版本确认用途。',
      risk: '未知',
      protection: '保护级别未知'
    }
  const [name, description, level] = entry
  const protection = special.has(key)
    ? '特殊访问'
    : level === 1
      ? '危险权限'
      : level === 0
        ? '普通权限'
        : '签名或系统受限'
  // Relative impact of the capability, independent of actual grants or an app's trustworthiness.
  const risk =
    mediumImpact.has(key) || id.startsWith('com.android.launcher.permission.')
      ? '中'
      : key === 'READ_ASSIST_STRUCTURE_SCREEN_CONTENT' ||
          key === 'WRITE_SMS' ||
          key === 'READ_PROFILE' ||
          level !== 0 ||
          special.has(key)
        ? '高'
        : '低'
  return { name, description, protection, risk }
}
