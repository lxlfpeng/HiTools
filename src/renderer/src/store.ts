import { create } from 'zustand'
import { addRecent, settings, type Desktop, type Settings } from '../../shared/settings'
import { lookup, type Tool } from './catalog'

declare global {
  interface Window {
    desktop: Desktop
  }
}
interface State {
  pendingApk?: import('../../shared/adb').InstalledApp
  pendingJson?: string
  notice?: { title: string; description: string }
  sessionError?: boolean
  restoreJson: boolean
  version: string
  prefs: Settings
  failed: boolean
  update: (patch: Partial<Settings>) => void
  routes: string[]
  cursor: number
  go: (id: string) => void
  move: (delta: number) => void
  query: string
  search: (query: string) => void
  dialog: 'settings' | 'keys' | Tool | null
  show: (dialog: State['dialog']) => void
}

export const useApp = create<State>((set, get) => ({
  restoreJson: false,
  version: '',
  prefs: settings(),
  failed: false,
  update: (patch) => {
    const prefs = settings({ ...get().prefs, ...patch })
    set({ prefs })
    window.desktop.save(prefs).then(
      () => set({ failed: false }),
      () => set({ failed: true })
    )
  },
  routes: ['home'],
  cursor: 0,
  query: '',
  dialog: null,
  go: (id) => {
    const { routes, cursor, prefs, update } = get()
    const tool = lookup(id)
    if (tool && !tool.view && !tool.planned) return set({ dialog: tool })
    if (tool && ((tool.view && prefs.trackRecent) || prefs.folded.includes(tool.group))) {
      update({
        recent: tool.view && prefs.trackRecent ? addRecent(prefs.recent, id) : prefs.recent,
        folded: prefs.folded.filter((group) => group !== tool.group)
      })
    }
    const next = routes[cursor] === id ? routes : [...routes.slice(0, cursor + 1), id].slice(-100)
    set({ query: '', routes: next, cursor: next === routes ? cursor : next.length - 1 })
  },
  move: (delta) => {
    const { routes, cursor, prefs, update } = get()
    const destination = routes[cursor + delta]
    if (!destination) return
    const tool = lookup(destination)
    if (tool && prefs.folded.includes(tool.group)) {
      update({ folded: prefs.folded.filter((group) => group !== tool.group) })
    }
    set({ cursor: cursor + delta, query: '' })
  },
  search: (query) => set({ query }),
  show: (dialog) => set({ dialog })
}))

export function toggleFavorite(id: string) {
  const {
    prefs: { favorites },
    update
  } = useApp.getState()
  update({ favorites: favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id] })
}
