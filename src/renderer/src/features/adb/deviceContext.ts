import { createContext } from 'react'
import type { PackageResult, ProcessRow } from '../../../../shared/adb'

export type ProcessLink = {
  page: '应用' | '日志' | '文件' | '性能'
  user: string
  path?: string
  system?: boolean
} & ({ row: ProcessRow; pkg?: never } | { row?: never; pkg: string })

function createContexts() {
  const Target = createContext<{
    serial: string
    active: boolean
    sessionId?: number
    link?: ProcessLink
    navigate?: (target: ProcessLink) => void
  }>({
    serial: '',
    active: false
  })
  const PackageReports = createContext<(user: string, result: PackageResult) => void>(() => {})
  return { Target, PackageReports }
}

// Fast Refresh can reload a panel separately from its mounted providers.
// Preserve only the context identities, never a device or session value.
const hot = import.meta.hot?.data
export const { Target, PackageReports }: ReturnType<typeof createContexts> = hot
  ? (hot.contexts ??= createContexts())
  : createContexts()
