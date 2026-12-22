import type { Package } from '../../../../shared/adb'
import fallback from './package-default.svg'

export function iconUrl(app: Pick<Package, 'icon' | 'defaultIcon'>) {
  return !app.defaultIcon && app.icon && /^[a-zA-Z0-9+/=]+$/.test(app.icon)
    ? 'data:image/png;base64,' + app.icon
    : fallback
}
