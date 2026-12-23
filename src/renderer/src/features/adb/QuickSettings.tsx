import { Switch } from 'antd'
import { Fingerprint, Crosshair, PanelsTopLeft, RotateCw, Moon, Timer, SlidersHorizontal } from 'lucide-react'
import {
  sleepTimeouts,
  type QuickSetting,
  type QuickSettings as Values
} from '../../../../shared/adbOverview'

const switches = [
  ['show_touches', '显示触摸位置', Fingerprint, '触摸屏幕时显示圆点'],
  ['pointer_location', '显示指针位置', Crosshair, '显示触摸坐标和滑动轨迹'],
  ['debug.layout', '显示布局边界', PanelsTopLeft, '标出控件边界。部分应用需重新打开才能看到变化'],
  ['accelerometer_rotation', '自动旋转', RotateCw, '根据手机方向自动旋转屏幕']
] as const
const nightLabels: Record<string, string> = {
  yes: '深色',
  no: '浅色',
  auto: '自动',
  custom_schedule: '定时',
  custom_bedtime: '就寝模式',
  custom: '自定义'
}
function duration(ms: number) {
  if (ms === 2147483647) return '永不'
  if (ms >= 3600000 && ms % 3600000 === 0) return ms / 3600000 + ' 小时'
  if (ms >= 60000 && ms % 60000 === 0) return ms / 60000 + ' 分钟'
  return ms / 1000 + ' 秒'
}

interface Props {
  settings: Values
  user: string
  locked: boolean
  change: (key: QuickSetting, value: string, label: string) => void
}

export function QuickSettings({ settings, user, locked, change }: Props) {
  const available = /^\d+$/.test(user)
  const disabled = locked || !available
  const { night, screen_off_timeout: timeout } = settings
  return (
    <div className="overview-quick" role="group" aria-label="快捷设置">
      <h3>
        <SlidersHorizontal size={16} />
        快捷设置
      </h3>
      <div className="quick-grid">
        {switches.map(([key, label, Icon, tip]) => {
          const current = settings[key]
          return (
            <div className="quick-item" key={key} title={tip}>
              <Icon size={15} aria-hidden="true" />
              <span>{label}</span>
              {current === undefined ? (
                <span className="quick-missing">不可用</span>
              ) : (
                <Switch
                  size="small"
                  aria-label={label}
                  checked={current === '1'}
                  disabled={disabled}
                  onChange={(checked) => change(key, checked ? '1' : '0', label)}
                />
              )}
            </div>
          )
        })}
        <label className="quick-item" title="调整手机系统主题。手动选择会替换当前自动或定时模式。">
          <Moon size={15} aria-hidden="true" />
          <span>深色模式</span>
          <select
            aria-label="深色模式"
            value={night ?? ''}
            disabled={disabled || !night}
            onChange={(e) => change('night', e.target.value, '深色模式')}
          >
            {!night && <option value="">不可用</option>}
            {night && !['yes', 'no'].includes(night) && (
              <option disabled value={night}>
                {nightLabels[night]}
              </option>
            )}
            <option value="no">浅色</option>
            <option value="yes">深色</option>
          </select>
        </label>
        <label className="quick-item" title="无操作后进入休眠的时间。实际锁屏时间取决于设备的安全策略。">
          <Timer size={15} aria-hidden="true" />
          <span>屏幕休眠时间</span>
          <select
            aria-label="屏幕休眠时间"
            value={timeout ?? ''}
            disabled={disabled || !timeout}
            onChange={(e) => change('screen_off_timeout', e.target.value, '屏幕休眠时间')}
          >
            {!timeout && <option value="">不可用</option>}
            {timeout && !sleepTimeouts.some((ms) => String(ms) === timeout) && (
              <option disabled value={timeout}>
                {duration(+timeout)}
              </option>
            )}
            {sleepTimeouts.map((ms) => (
              <option key={ms} value={ms}>
                {duration(ms)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!available && <p className="error">无法确认当前 Android 用户，请刷新概览。</p>}
    </div>
  )
}
