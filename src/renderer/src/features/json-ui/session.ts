import { validateSession, type Session } from '../../../../shared/session'
import { useApp } from '../../store'
const storageKey = 'hitools.json.tabs'
let initial: Session | null = null
let capture: (() => Session) | undefined
export function readSession() {
  return initial
}
export function bindSession(snapshot: () => Session) {
  capture = snapshot
  initial = null
  return () => {
    capture = undefined
  }
}
export function toggleSession(enabled: boolean) {
  const value = enabled ? (capture?.() ?? { tabs: [], selected: 0 }) : null
  if (window.desktop.writeSession(value, false)) {
    if (!enabled) initial = null
    useApp.setState({ restoreJson: enabled })
    localStorage.removeItem(storageKey)
  }
}
export async function initializeSession() {
  // Only the main window owns the JSON session. Auxiliary windows share this module.
  window.addEventListener('beforeunload', saveOnExit)
  initial = await window.desktop.readSession()
  const legacy = localStorage.getItem(storageKey)
  if (!initial && legacy) {
    initial = validateSession(JSON.parse(legacy))
    if (window.desktop.writeSession(initial, false)) localStorage.removeItem(storageKey)
  } else if (initial && legacy) localStorage.removeItem(storageKey)
  useApp.setState({ restoreJson: !!initial })
}
function saveOnExit(event: BeforeUnloadEvent) {
  const session = useApp.getState().restoreJson ? capture?.() : undefined
  if (!window.desktop.writeSession(session, true)) {
    event.preventDefault()
    event.returnValue = false
  }
}
