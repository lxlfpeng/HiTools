import { iconUrl } from '../adb/iconUrl'
import type { AppEntry } from './model'

const fallback = iconUrl({})

export function AppIcon({ app, size = 32 }: { app: AppEntry; size?: number }) {
  return (
    <img
      className="stat-app-icon"
      alt=""
      width={size}
      height={size}
      decoding="async"
      draggable={false}
      src={iconUrl(app)}
      onError={({ currentTarget }) => {
        if (currentTarget.getAttribute('src') !== fallback) currentTarget.src = fallback
      }}
    />
  )
}
