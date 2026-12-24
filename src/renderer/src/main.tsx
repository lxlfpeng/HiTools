import { cache } from './features/stats/cache'
import { initializeSession } from './features/json-ui/session'
import { createRoot } from 'react-dom/client'
import { useApp } from './store'
import App from './App'
import './styles/base.scss'
import './styles/flat.scss'
import './styles/palettes.scss'

const root = createRoot(document.getElementById('root')!)
if (location.hash === '#cast' || location.hash === '#devices') {
  window.desktop.adb.onAppearance((appearance) =>
    useApp.setState((s) => ({ prefs: { ...s.prefs, ...appearance } }))
  )
  if (location.hash === '#cast') {
    void import('./features/adb/screencast/Screencast').then(({ CastWindow }) => root.render(<CastWindow />))
  } else {
    document.title = '设备连接'
    void import('./features/adb/DeviceManager').then(({ DeviceManager }) => root.render(<DeviceManager />))
  }
} else
  window.desktop
    .load()
    .then(async ({ version, preferences }) => {
      try {
        await initializeSession()
      } catch {
        useApp.setState({ sessionError: true })
      }
      useApp.setState({ version, prefs: preferences })
      root.render(<App />)
      void cache.trim().catch(() => {})
    })
    .catch(() => {
      root.render(<p>无法加载 HiTools。请重新打开应用。</p>)
    })
