import { initializeSession } from './features/json-ui/session'
import { createRoot } from 'react-dom/client'
import { useApp } from './store'
import App from './App'
import './styles/base.scss'
import './styles/flat.scss'

const root = createRoot(document.getElementById('root')!)
if (location.hash === '#cast') {
  void import('./features/adb/screencast/Screencast').then(({ Screencast }) => root.render(<Screencast />))
} else if (location.hash === '#devices') {
  document.title = '设备管理器'
  window.desktop.adb.onManagerTheme((theme) => useApp.setState((s) => ({ prefs: { ...s.prefs, theme } })))
  void import('./features/adb/DeviceManager').then(({ DeviceManager }) => root.render(<DeviceManager />))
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
    })
    .catch(() => {
      root.render(<p>无法加载 HiTools。请重新打开应用。</p>)
    })
