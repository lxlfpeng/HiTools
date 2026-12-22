import {
  Activity,
  BatteryCharging,
  Bell,
  Bluetooth,
  CalendarDays,
  Camera,
  Contact,
  Fingerprint,
  FolderOpen,
  Globe,
  Images,
  KeyRound,
  MapPin,
  MessageSquare,
  Mic,
  Music,
  Nfc,
  PackageOpen,
  Phone,
  Settings,
  Smartphone,
  Timer,
  Vibrate,
  Video,
  Wifi,
  type LucideIcon
} from 'lucide-react'

export interface RuleIcon {
  src: string
  monochrome: boolean
}

// Use the scan's rule snapshot, even if the user installs a new pack while browsing results.
export function ruleIcons(catalog: string) {
  return scanCatalog(catalog).icons
}

export function scanCatalog(catalog: string) {
  const {
    rules,
    details,
    icons
  }: {
    rules: { iconName: string; singleColorIcon?: boolean }[]
    details: import('./explain').Details
    icons: Record<string, string>
  } = JSON.parse(catalog)
  const images = new Map<string, RuleIcon>()
  for (const { iconName, singleColorIcon } of rules) {
    const svg = icons[iconName]
    if (images.has(iconName) || iconName === 'ic_sdk_placeholder' || typeof svg !== 'string') continue
    images.set(iconName, {
      src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg),
      monochrome: !!singleColorIcon
    })
  }
  return { icons: images, details }
}

const permissions: [RegExp, LucideIcon][] = [
  [/CAMERA/, Camera],
  [/LOCATION|GPS/, MapPin],
  [/RECORD_AUDIO|MICROPHONE/, Mic],
  [/BLUETOOTH/, Bluetooth],
  [/WIFI/, Wifi],
  [/NFC/, Nfc],
  [/INTERNET|NETWORK|VPN/, Globe],
  [/NOTIFICATION/, Bell],
  [/CONTACTS|ACCOUNTS/, Contact],
  [/CALENDAR/, CalendarDays],
  [/SMS|MMS|WAP_PUSH/, MessageSquare],
  [/PHONE|CALL|VOICEMAIL|SIP/, Phone],
  [/BIOMETRIC|FINGERPRINT|FACE_AUTH/, Fingerprint],
  [/MEDIA_IMAGES|MEDIA_VISUAL|WALLPAPER/, Images],
  [/MEDIA_VIDEO|MEDIA_PROJECTION/, Video],
  [/AUDIO|MEDIA_PLAYBACK/, Music],
  [/STORAGE|FILES|DOWNLOAD/, FolderOpen],
  [/SENSOR|ACTIVITY_RECOGNITION|HEALTH|^health\./, Activity],
  [/BATTERY|WAKE_LOCK/, BatteryCharging],
  [/VIBRATE/, Vibrate],
  [/ALARM/, Timer],
  [/PACKAGES|PACKAGE_USAGE/, PackageOpen],
  [/SETTINGS|SYSTEM_ALERT_WINDOW/, Settings],
  [/BOOT_COMPLETED|FOREGROUND_SERVICE/, Smartphone]
]
export function permissionIcon(name: string) {
  const prefix = 'android.permission.'
  if (!name.startsWith(prefix)) return KeyRound
  const capability = name.slice(prefix.length)
  return permissions.find(([pattern]) => pattern.test(capability))?.[1] ?? KeyRound
}
