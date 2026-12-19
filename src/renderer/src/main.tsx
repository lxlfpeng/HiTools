import { initializeSession } from './features/json-ui/session'
import { createRoot } from 'react-dom/client'
import { useApp } from './store'
import App from './App'
import './styles/base.scss'
import './styles/flat.scss'

const root = createRoot(document.getElementById('root')!)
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
