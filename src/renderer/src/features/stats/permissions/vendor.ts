// Non-framework permissions belong to the declaring service. Do not infer a
// platform protection level from the suffix, or match unrelated app permissions.
type Risk = '低' | '中' | '高' | '未知'
type Entry = [name: string, description: string, risk: Risk]
export const vendorPermissions = new Map<string, Entry>([
  [
    'com.google.android.gms.permission.AD_ID',
    [
      'Google 广告 ID',
      '通过 Google Play 服务请求广告标识符。面向 Android 13 及以上的应用需要声明此项，标识符是否可用还取决于用户设置。',
      '中'
    ]
  ],
  [
    'com.android.vending.CHECK_LICENSE',
    ['Google Play 许可验证', '通过 Google Play 检查应用的使用许可。', '低']
  ],
  [
    'com.google.android.gms.permission.ACTIVITY_RECOGNITION',
    ['Google 运动识别', '旧版 Google Play 服务的活动识别接口，用于推测步行、乘车等运动状态。', '高']
  ],
  [
    'com.android.vending.BILLING',
    [
      'Google Play 应用内购买',
      '接入 Google Play 结算服务，提供应用内商品或订阅。声明此项不代表用户已经付款。',
      '中'
    ]
  ],
  [
    'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
    ['Google Play 安装来源', '通过应用商店查询安装来源和相关时间，常用于推广归因。', '中']
  ],
  [
    'com.google.android.providers.gsf.permission.READ_GSERVICES',
    ['Google 服务配置', '请求读取 Google 服务框架提供的配置值。可访问的内容取决于设备和服务版本。', '中']
  ],
  [
    'com.google.android.c2dm.permission.RECEIVE',
    ['Google 消息推送', '允许接收 Google 消息服务下发给本应用的推送消息，常见于 FCM。', '低']
  ],
  [
    'com.hihonor.push.permission.READ_PUSH_NOTIFICATION_INFO',
    ['荣耀推送通知信息', '请求读取荣耀推送服务为本应用提供的通知信息。', '中']
  ],
  [
    'com.huawei.pushagent.permission.RICHMEDIA_PROVIDER',
    ['华为富媒体推送', '用于华为推送服务的富媒体内容访问，具体范围取决于服务版本。', '中']
  ],
  [
    'com.huawei.appmarket.service.commondata.permission.GET_COMMON_DATA',
    ['华为应用市场公共数据', '请求华为应用市场提供的公共服务数据。具体字段取决于服务接口。', '中']
  ],
  [
    'com.asus.msa.SupplementaryDID.ACCESS',
    ['华硕设备标识服务', '请求访问设备的补充标识服务，常见于移动安全联盟的标识符接口。', '中']
  ],
  [
    'freemme.permission.msa',
    ['Freeme 标识服务', '用于访问 Freeme 系统提供的移动安全联盟设备标识服务。', '中']
  ],
  [
    'freemme.permission.msa.SECURITY_ACCESS',
    ['Freeme 标识服务访问校验', '用于 Freeme 系统的设备标识服务访问校验。', '中']
  ],
  [
    'com.htc.launcher.permission.UPDATE_SHORTCUT',
    ['HTC 更新快捷方式', '请求更新 HTC 桌面的应用快捷方式或其角标。', '低']
  ],
  [
    'com.miui.home.launcher.permission.INSTALL_WIDGET',
    ['小米桌面小部件', '请求在 MIUI 桌面添加小部件，具体行为取决于系统和桌面设置。', '中']
  ],
  [
    'com.miui.home.launcher.permission.UNINSTALL_SHORTCUT',
    ['小米移除桌面快捷方式', '请求从 MIUI 桌面移除快捷方式。', '中']
  ],
  [
    'com.huawei.android.launcher.permission.UNINSTALL_SHORTCUT',
    ['华为移除桌面快捷方式', '请求从华为桌面移除快捷方式。', '中']
  ]
])
for (const [key, vendor] of [
  ['com.coloros.mcs.permission.RECIEVE_MCS_MESSAGE', 'OPPO ColorOS'],
  ['com.heytap.mcs.permission.RECIEVE_MCS_MESSAGE', 'OPPO / HeyTap'],
  ['com.meizu.c2dm.permission.RECEIVE', '魅族'],
  ['com.meizu.flyme.push.permission.RECEIVE', '魅族 Flyme'],
  ['com.meizu.flyme.permission.PUSH', '魅族 Flyme']
])
  vendorPermissions.set(key, [
    vendor + ' 消息推送',
    '用于接收' + vendor + ' 推送通道为本应用发送的消息。',
    '低'
  ])

for (const [key, vendor] of [
  ['com.huawei.android.launcher.permission.CHANGE_BADGE', '华为'],
  ['com.hihonor.android.launcher.permission.CHANGE_BADGE', '荣耀'],
  ['com.vivo.notification.permission.BADGE_ICON', 'vivo'],
  ['com.sec.android.provider.badge.permission.WRITE', '三星'],
  ['com.sonymobile.home.permission.PROVIDER_INSERT_BADGE', '索尼'],
  ['com.sonyericsson.home.permission.BROADCAST_BADGE', '索尼爱立信'],
  ['com.anddoes.launcher.permission.UPDATE_COUNT', 'Apex'],
  ['com.majeur.launcher.permission.UPDATE_BADGE', 'Majeur'],
  ['me.everything.badger.permission.BADGE_COUNT_WRITE', 'EverythingMe']
])
  vendorPermissions.set(key, [vendor + ' 桌面角标', '请求更新桌面应用图标上的未读数量或提醒标记。', '低'])

for (const [key, vendor] of [
  ['com.sec.android.provider.badge.permission.READ', '三星'],
  ['me.everything.badger.permission.BADGE_COUNT_READ', 'EverythingMe']
])
  vendorPermissions.set(key, [vendor + ' 读取桌面角标', '请求查询桌面图标的角标计数。', '低'])

for (const [prefix, vendor] of [
  ['com.android.launcher', 'Android'],
  ['com.android.launcher2', 'Android'],
  ['com.android.launcher3', 'Android'],
  ['com.huawei.android.launcher', '华为'],
  ['com.huawei.launcher2', '华为'],
  ['com.huawei.launcher3', '华为'],
  ['com.hihonor.android.launcher', '荣耀'],
  ['com.miui.home', '小米 MIUI'],
  ['com.miui.mihome2', '小米 MIUI'],
  ['com.htc.launcher', 'HTC'],
  ['com.oppo.launcher', 'OPPO'],
  ['com.samsung.android.launcher', '三星']
]) {
  vendorPermissions.set(prefix + '.permission.READ_SETTINGS', [
    vendor + ' 读取桌面设置',
    '请求读取桌面配置，例如快捷方式或图标信息，范围由桌面程序决定。',
    '中'
  ])
  vendorPermissions.set(prefix + '.permission.WRITE_SETTINGS', [
    vendor + ' 修改桌面设置',
    '请求修改桌面配置，例如快捷方式或图标信息，范围由桌面程序决定。',
    '中'
  ])
}
