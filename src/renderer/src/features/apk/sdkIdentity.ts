// LibChecker's localized labels can differ between rules with the same UUID.
// The messaging Intent has a separate record from the service and JNI rules.
const equivalents = new Map([
  ['12D8BB6C-93DC-4258-AF63-388E5C2C4A8F', '90E071CD-011F-4338-9F9A-343BDE59DB11'],
  // Agora RTC native FFmpeg extension and SDK.
  ['DB412535-00FF-4BBF-87AE-1B91E0C7C852', 'E0018805-1F10-4089-A249-DFA19BF24B83'],
  // Microsoft 1DS native library variants.
  ['1CB1AF2A-09EF-4EEF-9AE7-D2F43FD4BD9E', '3A2D8C47-1A1B-45B4-9F73-5FD53AA5D807']
])
const aliases = new Map([['FCM', 'Firebase Cloud Messaging']])

// Classify the product, never the package containing it. Specific services
// take precedence over their vendor's broader platform.
const categories: [string, RegExp][] = [
  [
    'Android 基础库',
    /^(Jetpack\b|AndroidX\b|File Provider$|RenderScript\b|Android Support Library$|Google Play (Services|Core|Legacy Photo Picker)$)/i
  ],
  ['推送', /推送|\b(Push|FCM|Firebase Cloud Messaging|MiPush|JPush|OneSignal|PushKit|UnifiedPush)\b|^个推$/i],
  ['支付', /支付|银联|招商银行|\b(Pay|Payments?|Billing|Stripe|PayPal|Alipay|RevenueCat)\b/i],
  [
    '广告',
    /广告|穿山甲|优量汇|移动应用推广|\b(AdMob|Ads?|Pangle|Mintegral|IronSource|Liftoff Monetize|TanX|BeiZi|AppLovin|AdColony|InMobi|Vungle|AdSense|AdView)\b/i
  ],
  [
    '统计分析',
    /统计|埋点|神策分析|\b(Analytics|AppsFlyer|Adjust|Mixpanel|Amplitude|DataFinder|Flurry|Umeng Analytics|1DS)\b/i
  ],
  [
    '稳定性与监控',
    /崩溃|监控|日志|\b(Bugly|Crashlytics|Sentry|APM|APMInsight|Datadog|LeakCanary|Logan|Mars|CrashReport|Crashpad)\b/i
  ],
  ['地图与定位', /地图|定位|导航|\b(Places|Maps?|Mapbox|Location|HERE SDK|AMap)\b/i],
  ['登录与认证', /认证|验证|登录|账号|核身|OAuth|\b(Sign-In|Auth|AppAuth|Login|Identity|Captcha)\b/i],
  [
    '安全与风控',
    /安全|风控|加固|反外挂|爱加密|易盾|数美|御安全|乐固|\b(Security|SafetyNet|Play Integrity|reCAPTCHA)\b/i
  ],
  [
    '社交与通信',
    /社交|分享|微博|微信|开放平台|抖音 SDK|云信|通信|客服|\b(IM|Chat|Telegram|Facebook|Twitter|WhatsApp|WeChat|Share)\b/i
  ],
  ['商业服务', /百川电商|开普勒|电商|^(AppGallery Connect|HMS Core|mPaaS|Firebase|京媒 SDK)$/i],
  ['数据存储', /数据库|\b(MMKV|SQLite|Realm|ObjectBox|SQLCipher|WCDB|GreenDAO|LevelDB|RocksDB|LitePal)\b/i],
  [
    '音视频与图像',
    /音频|音视频|视频|语音|播放|特效|美颜|\b(Agora|RTC|FFmpeg|WebRTC|IJKPlayer|Glide|Fresco|Picasso|ExoPlayer|SoundTouch|Filament|uCrop|OpenCV|PictureSelector|OpenH264|libavif|libjpeg-turbo|libYUV|GPUImage|GIFLIB|PAG|Opus)\b/i
  ],
  [
    '开发框架',
    /^(Flutter|React Native|react-native-|Unity\b|Compose Multiplatform|Cocos|Expo\b|Hermes JS Engine|Dart JNI|libGDX)/i
  ],
  [
    '网络与下载',
    /下载|\b(OkHttp|Cronet|Retrofit|LibCurl|FileDownloader|OkDownload|TQUIC|XQUIC|HTTPDNS|DNS|Netty|Volley)\b/i
  ]
]
export function sdkCategory(name: string) {
  return categories.find(([, pattern]) => pattern.test(name))?.[0] ?? '其他'
}
export interface SdkIdentity {
  id: string
  name: string
  aliases: string[]
  category: string
}
type Detail = { uuid: string; locales: Record<string, { label?: string }> }
export function sdkIdentities(details: Record<string, Detail>) {
  const names = new Map<string, Map<string, number>>()
  const officialId = (uuid: string) => 'lc:' + (equivalents.get(uuid) ?? uuid)
  for (const detail of Object.values(details)) {
    const id = officialId(detail.uuid)
    const name = (detail.locales['zh-Hans']?.label || detail.locales.en?.label)?.trim()
    if (!name) continue
    const counts = names.get(id) ?? new Map<string, number>()
    counts.set(name, (counts.get(name) ?? 0) + 1)
    names.set(id, counts)
  }
  const known = new Map<string, SdkIdentity>()
  for (const [id, counts] of names) {
    const sorted = [...counts.keys()].sort(
      (a, b) => counts.get(b)! - counts.get(a)! || a.localeCompare(b, 'zh-CN')
    )
    const name = aliases.get(sorted[0]) ?? sorted[0]
    const other = new Set(sorted)
    for (const [alias, canonical] of aliases) if (name === canonical) other.add(alias)
    other.delete(name)
    known.set(id, { id, name, aliases: [...other], category: sdkCategory(name) })
  }
  return (label: string, uuid: string | undefined, custom: boolean): SdkIdentity => {
    if (custom) return { id: 'local:' + label, name: label, aliases: [], category: '自定义' }
    const name = aliases.get(label.trim()) ?? label.trim()
    const id = uuid ? officialId(uuid) : 'name:' + name
    return known.get(id) ?? { id, name, aliases: name === label ? [] : [label], category: sdkCategory(name) }
  }
}
