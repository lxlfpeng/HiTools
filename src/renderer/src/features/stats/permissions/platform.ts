// Version-specific descriptions override the platform's generic permission strings.
export const platformNotes: Record<string, [string, string, number]> = {
  READ_PHONE_STATE: [
    '读取电话状态',
    '可查询部分电话和通话状态。Android 10 起普通应用仅凭此权限无法读取 IMEI 等不可重置标识符。面向 Android 11 及以上时，读取本机号码的相关接口通常需要 READ_PHONE_NUMBERS。',
    1
  ],
  READ_PHONE_NUMBERS: [
    '读取本机号码',
    '可请求读取与 SIM 卡或订阅关联的电话号码，系统或运营商可能没有提供号码。',
    1
  ],
  ACCESS_BACKGROUND_LOCATION: [
    '后台定位',
    '允许在后台获取位置，精度仍受前台定位授权约束。Android 11 起，面向该版本及以上的应用需要引导用户到系统设置允许始终访问。',
    1
  ],
  BLUETOOTH: [
    '连接蓝牙设备',
    '旧版蓝牙连接权限。面向 Android 12 及以上时，与已配对设备通信通常需要 BLUETOOTH_CONNECT。',
    0
  ],
  BLUETOOTH_ADMIN: [
    '管理蓝牙设备',
    '旧版蓝牙管理权限。面向 Android 12 及以上时，扫描、连接和广播分别受新的附近设备权限限制。',
    0
  ],
  BLUETOOTH_SCAN: [
    '扫描附近蓝牙设备',
    'Android 12 起用于发现附近的蓝牙设备。若通过扫描推断位置，还需遵守定位授权要求。',
    1
  ],
  BLUETOOTH_CONNECT: ['连接蓝牙设备', 'Android 12 起用于和已配对的蓝牙设备通信，例如耳机或手表。', 1],
  BLUETOOTH_ADVERTISE: ['蓝牙广播', 'Android 12 起允许应用广播蓝牙信号，使其他设备能够发现本设备。', 1],
  ACCESS_WIFI_STATE: [
    '查看 Wi-Fi 状态',
    '可查询 WLAN 连接状态。网络名称、接入点地址等信息还受系统版本和定位设置限制。',
    0
  ],
  CHANGE_WIFI_STATE: [
    '管理 Wi-Fi 连接',
    '用于请求 WLAN 连接相关操作。面向 Android 10 及以上的普通应用不能仅凭此权限直接开关 Wi-Fi。',
    0
  ],
  NEARBY_WIFI_DEVICES: [
    '附近的 Wi-Fi 设备',
    '面向 Android 13 及以上时，管理部分附近 WLAN 设备连接需要此权限。扫描结果等部分接口仍需定位权限。',
    1
  ],
  READ_MEDIA_IMAGES: [
    '读取共享图片',
    'Android 13 起用于读取其他应用保存的共享图片。Android 14 起用户可只允许访问选中的照片和视频。',
    1
  ],
  READ_MEDIA_VIDEO: [
    '读取共享视频',
    'Android 13 起用于读取其他应用保存的共享视频。Android 14 起用户可只允许访问选中的照片和视频。',
    1
  ],
  READ_MEDIA_AUDIO: [
    '读取共享音频',
    'Android 13 起用于读取其他应用保存的共享音频文件，不包含麦克风录音权限。',
    1
  ],
  READ_MEDIA_VISUAL_USER_SELECTED: [
    '访问选中的照片和视频',
    'Android 14 起用于访问用户选中的部分图片和视频，用户可以调整选择范围。',
    1
  ],
  POST_NOTIFICATIONS: [
    '发送通知',
    'Android 13 起，发送大多数通知前需获得用户授权。此权限不用于读取其他应用的通知。',
    1
  ],
  SCHEDULE_EXACT_ALARM: [
    '设置精确闹钟',
    '允许按指定时间触发闹钟或提醒。此项特殊访问可由用户在系统设置中管理。',
    2
  ],
  SYSTEM_ALERT_WINDOW: [
    '显示悬浮窗',
    '允许在其他应用上方显示内容，例如浮动工具栏。悬浮窗可能遮挡其他应用的界面或干扰操作。',
    2
  ],
  REQUEST_INSTALL_PACKAGES: [
    '请求安装应用',
    '用于向系统发起安装 APK 的请求。允许此来源安装应用不代表应用可以静默安装。',
    2
  ],
  READ_PROFILE: [
    '读取个人资料',
    '旧版联系人个人资料权限。实际可访问的联系人内容取决于系统版本和联系人授权。',
    0
  ],
  WRITE_SMS: ['写入短信', '旧版短信写入声明。现代系统限制短信数据库写入，通常由默认短信应用处理。', 0],
  SUBSCRIBED_FEEDS_READ: ['读取订阅信息', '旧版同步服务使用的订阅读取权限，实际支持情况取决于系统版本。', 0],
  SUBSCRIBED_FEEDS_WRITE: ['修改订阅信息', '旧版同步服务使用的订阅写入权限，实际支持情况取决于系统版本。', 0],
  ACCESS_MOCK_LOCATION: ['模拟位置', '旧版模拟定位权限。现代系统通常通过开发者选项指定模拟位置信息应用。', 2],
  READ_WIFI_CREDENTIAL: ['读取 Wi-Fi 凭据', '受信任的系统组件可读取受保护的无线网络连接凭据。', 2],
  TETHER_PRIVILEGED: ['管理网络共享', '允许系统授权的组件控制热点和网络共享功能。', 2],
  CONNECTIVITY_USE_RESTRICTED_NETWORKS: ['访问受限网络', '允许受信任的系统组件使用受限制的网络连接。', 2],
  MANAGE_USB: ['管理 USB 设备', '系统组件用于管理 USB 连接及设备访问。', 2],
  READ_PRECISE_PHONE_STATE: ['读取详细电话状态', '可获取精细的电话服务或通话状态信息。', 2],
  MANAGE_DOCUMENTS: ['管理文档访问', '受信任的系统组件用于管理文档提供方和文档访问。', 2],
  ALLOCATE_AGGRESSIVE: ['请求额外存储空间', '系统可通过更积极地清理缓存来满足空间分配请求。', 2],
  REAL_GET_TASKS: ['获取运行任务', '可查询受系统限制的任务列表，可能包含其他应用的活动。', 2],
  SET_TIME: ['修改系统时间', '允许系统授权的组件调整设备时间。', 2],
  SET_TIME_ZONE: ['修改系统时区', '允许受信任的系统组件调整设备时区。', 2],
  FORCE_STOP_PACKAGES: ['强行停止应用', '受信任的系统组件可强制停止其他应用。', 2],
  SET_ANIMATION_SCALE: ['设置动画速度', '允许调整系统窗口和过渡动画的速度。', 2],
  WRITE_APN_SETTINGS: ['修改移动网络接入点', '允许修改运营商移动数据连接的 APN 配置。', 2],
  SET_DEBUG_APP: ['设置调试应用', '系统受限操作，用于指定要调试的应用。', 2],
  GET_ACCOUNTS_PRIVILEGED: ['查询受限账号信息', '允许受信任的组件查询设备账号列表。', 2],
  STATUS_BAR: ['控制状态栏', '允许系统授权的组件操作状态栏。', 2],
  STATUS_BAR_SERVICE: ['管理状态栏服务', '用于受保护的系统状态栏服务交互。', 2],
  GET_APP_OPS_STATS: ['读取应用操作记录', '允许查询系统记录的应用操作及相关权限使用状态。', 2],
  UPDATE_APP_OPS_STATS: ['更新应用操作记录', '允许受信任的组件更新系统维护的应用操作记录。', 2],
  HIDE_NON_SYSTEM_OVERLAY_WINDOWS: ['隐藏第三方悬浮窗', '用于在敏感界面上限制非系统覆盖窗口显示。', 2],
  INJECT_EVENTS: ['模拟输入事件', '受信任的系统组件可以向窗口发送按键或触摸等输入事件。', 2],
  STOP_APP_SWITCHES: ['限制应用切换', '允许系统组件暂时限制应用之间的界面切换。', 2],
  MANAGE_DEVICE_ADMINS: ['管理设备管理员', '受信任的系统组件用于管理设备管理员配置。', 2],
  READ_INSTALLED_SESSION_PATHS: ['读取安装会话路径', '用于查询安装会话所涉及的文件路径。', 2],
  MOVE_PACKAGE: ['迁移应用', '允许系统组件在存储卷之间移动已安装的应用。', 2],
  GRANT_RUNTIME_PERMISSIONS: ['授予运行时权限', '受系统信任的权限管理组件可授予应用运行时权限。', 2],
  REVOKE_RUNTIME_PERMISSIONS: ['撤销运行时权限', '受系统信任的权限管理组件可撤销已授予应用的运行时权限。', 2],
  READ_FRAME_BUFFER: ['读取屏幕缓冲区', '受保护的系统组件可读取屏幕图像内容。', 2],
  CAPTURE_AUDIO_OUTPUT: ['捕获音频输出', '允许受信任的系统组件捕获设备播放的音频。', 2],
  LOADER_USAGE_STATS: ['加载器使用统计', '用于查询代码加载相关的使用统计信息。', 2],
  READ_NETWORK_USAGE_HISTORY: ['读取网络使用历史', '允许查询历史网络流量统计，可能涉及其他应用。', 2],
  MANAGE_NETWORK_POLICY: ['管理网络策略', '允许受信任的组件管理系统流量和联网限制。', 2],
  SET_HARMFUL_APP_WARNINGS: ['设置应用风险警告', '允许系统组件为应用设置风险警告。', 2],
  READ_RUNTIME_PROFILES: ['读取运行时配置文件', '可读取应用运行时收集的代码使用和性能优化信息。', 2],
  ENFORCE_UPDATE_OWNERSHIP: ['管理更新归属', '安装程序可请求由指定来源负责后续应用更新。', 0],
  ACCESS_LOCAL_NETWORK: [
    '访问本地网络',
    'Android 17 起用于访问局域网设备和服务，例如发现打印机或投屏设备。',
    1
  ],
  POST_PROMOTED_NOTIFICATIONS: [
    '发送突出显示的通知',
    '用于请求更醒目地展示符合条件的实时通知，具体效果取决于系统和通知设置。',
    0
  ],
  READ_ASSIST_STRUCTURE_SCREEN_CONTENT: [
    '读取界面辅助结构',
    '请求访问系统提供的界面辅助结构，实际内容取决于调用场景和系统限制。',
    0
  ]
}

// Seen in APK manifests but not declared as framework permissions by the
// reference platforms. These notes deliberately confer no protection level.
export const declarationNotes = new Map<string, [string, string]>([
  [
    'READ_APP_BADGE',
    [
      '读取桌面角标的声明',
      '可能与桌面角标计数有关。该名称未出现在参考系统权限清单中，实际支持情况由设备和桌面程序决定。'
    ]
  ],
  [
    'SYSTEM_OVERLAY_WINDOW',
    [
      '悬浮窗相关声明',
      'Android 的标准悬浮窗权限名为 SYSTEM_ALERT_WINDOW。仅凭当前名称无法判断应用能否显示悬浮窗。'
    ]
  ],
  [
    'RECEIVE_USER_PRESENT',
    ['解锁广播相关声明', 'USER_PRESENT 是用户解锁相关的广播动作。当前声明不能证明应用能接收该广播。']
  ],
  [
    'FLAG_GRANT_WRITE_URI_PERMISSION',
    [
      'URI 写入标志相关声明',
      'FLAG_GRANT_WRITE_URI_PERMISSION 是 Intent 的临时写入授权标志。在权限列表声明此名称不会自动获得文件写入能力。'
    ]
  ],
  [
    'ACTION_MANAGE_OVERLAY_PERMISSION',
    [
      '悬浮窗设置相关声明',
      'ACTION_MANAGE_OVERLAY_PERMISSION 是打开悬浮窗授权设置的动作。声明此名称不会授予悬浮窗权限。'
    ]
  ],
  [
    'RECORD_VIDEO',
    [
      '视频录制相关声明',
      'Android 常用 CAMERA 控制相机访问，录音还涉及 RECORD_AUDIO。不能由此名称推断已获得相机或麦克风权限。'
    ]
  ],
  [
    'READ_CLIPBOARD',
    ['剪贴板相关声明', 'Android 的剪贴板访问受系统版本和应用状态等条件限制。无法通过这个声明确认读取能力。']
  ],
  [
    'INSTALL_SHORTCUT',
    [
      '桌面快捷方式相关声明',
      '旧版桌面常用 com.android.launcher.permission.INSTALL_SHORTCUT。此声明能否生效取决于桌面程序。'
    ]
  ],
  [
    'ACCESS_SUPERUSER',
    [
      '超级用户相关声明',
      '此名称不属于参考系统的标准授权项。仅凭这项声明无法判断设备是否已 Root 或应用是否拥有超级用户权限。'
    ]
  ]
])
