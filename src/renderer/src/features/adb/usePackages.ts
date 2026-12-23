import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type {
  AdbResults,
  InstallOptions,
  Package,
  PackageAction,
  PackageResult
} from '../../../../shared/adb'
import { bridge, reason, useDevice } from './common'

export const PackageReports = createContext<(user: string, result: PackageResult) => void>(() => {})

export function usePackages(all: boolean, detailId?: string) {
  const state = useDevice()
  const { serial, active, revision, perform } = state
  const [data, setData] = useState<AdbResults['apps']>()
  const [reading, setReading] = useState(true)
  const [progress, setProgress] = useState<string>()
  const report = useContext(PackageReports)
  const [failure, setFailure] = useState('')
  const owner = useRef<string | undefined | null>(undefined)
  const lastUser = useRef<string | undefined>(undefined)
  const [userChange, reloadUser] = useState(0)
  useEffect(
    () =>
      bridge.onCastInstalled((device) => {
        if (device === serial) invalidate()
      }),
    [serial]
  )
  // Poll only the owner while visible. A profile change invalidates the selection and dialog.
  useEffect(() => {
    if (!active) return
    let canceled = false
    let timer: number
    async function check() {
      const expected = owner.current
      // undefined means a scan is running. null means the previous query failed:
      // retry the lightweight owner check until it succeeds, then load the list once.
      if (expected !== undefined) {
        try {
          const user = await bridge.run(serial, 'appUser')
          if (!canceled && owner.current === expected && expected !== user) {
            state.clearFeedback()
            invalidate()
          }
        } catch (e) {
          if (!canceled && owner.current === expected) {
            owner.current = null
            state.clearFeedback()
            setData(undefined)
            setFailure(reason(e))
          }
        }
      }
      if (!canceled) timer = window.setTimeout(check, 5000)
    }
    void check()
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [active, serial])
  useEffect(() => {
    owner.current = undefined
    const requestId = crypto.randomUUID()
    let closed = false
    setReading(true)
    setFailure('')
    setData(undefined)
    const unsubscribe = bridge.onAppsBatch((batch) => {
      if (batch.serial !== serial || batch.requestId !== requestId) return
      setData((prev) => ({ user: batch.user, rows: [...(prev?.rows ?? []), ...batch.rows] }))
    })
    // Only the final inventory has passed the end marker and Android user checks.
    bridge
      .run(serial, 'apps', all ? 'all' : 'user', requestId)
      .then((result) => {
        if (!closed) {
          if (lastUser.current !== undefined && lastUser.current !== result.user) state.clearFeedback()
          lastUser.current = result.user
          owner.current = result.user
          setData(result)
        }
      })
      .catch((e) => {
        if (!closed) {
          owner.current = null
          setData(undefined)
          setFailure(reason(e))
        }
      })
      .finally(() => {
        unsubscribe()
        if (!closed) setReading(false)
      })
    return () => {
      closed = true
      unsubscribe()
    }
  }, [serial, all, revision, userChange])

  const user = data?.user
  function updatePackage(user: string, id: string, updated: Package | null) {
    setData((prev) => {
      if (prev?.user !== user) return prev
      const rows = prev.rows.flatMap((row) => {
        if (row.id !== id) return [row]
        if (!updated || (!all && updated.system)) return []
        // Preserve diskstats only when live usage is unavailable for the same revision.
        if (!updated.key || updated.key !== row.key) return [updated]
        return [
          {
            ...updated,
            appSize: updated.appSize ?? row.appSize,
            dataSize: updated.dataSize ?? row.dataSize,
            cacheSize: updated.cacheSize ?? row.cacheSize
          }
        ]
      })
      return { user, rows }
    })
  }
  useEffect(() => {
    if (!user || reading) return
    return bridge.onPackageUpdate((change) => {
      if (change.serial === serial && change.user === user && owner.current === user)
        updatePackage(user, change.id, change.app)
    })
  }, [serial, user, reading, all])
  // The open dialog, selection and toolbar all read the same inventory row.
  useEffect(() => {
    if (!active || !detailId || !user || reading) return
    let closed = false
    bridge
      .run(serial, 'app', detailId, user)
      .then((updated) => {
        if (closed) return
        updatePackage(user, detailId, updated)
      })
      .catch(() => {
        // Service outages already return partial data. A rejected query can mean the
        // profile changed before or during the read. Stop displaying the previous owner.
        if (!closed && owner.current === user) invalidate()
      })
    return () => {
      closed = true
    }
  }, [active, serial, user, detailId, reading, revision])

  function invalidate() {
    owner.current = undefined
    setData(undefined)
    setReading(true)
    reloadUser((n) => n + 1)
  }
  async function operate(action: PackageAction | 'thaw', item: Package) {
    if (!user || reading) return
    return perform(async () => {
      const result = await bridge.run(serial, action, item.id, user)
      // State changes are pushed from the verified device read in the main process.
      if (result && action === 'clear') {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        const updated = await bridge.run(serial, 'app', item.id, user)
        setData((prev) =>
          prev === data
            ? {
                user,
                rows: data.rows.flatMap((row) => (row.id !== item.id ? row : updated ? [updated] : []))
              }
            : prev
        )
      }
      return result
    }, action === 'uninstall')
  }
  function watchProgress(user: string) {
    return bridge.onPackageProgress((event) => {
      if (event.serial === serial && event.user === user)
        setProgress('正在' + event.operation + ' ' + event.index + ' / ' + event.total + '　' + event.name)
    })
  }
  function batch(action: PackageAction, ids: string[]) {
    if (!user || reading) return
    return perform(async () => {
      const unsubscribe = watchProgress(user)
      try {
        const result = await bridge.runPackages(serial, user, action, ids)
        if (!result) return ''
        if (result.failures.length) report(user, result)
        if (result.interrupted) {
          invalidate()
          return ''
        }
        const completed = new Set(result.completed)
        if (completed.size && (action === 'uninstall' || action === 'clear')) {
          setData((prev) => {
            if (prev !== data) return prev
            const rows = data.rows
              .filter((row) => action !== 'uninstall' || !completed.has(row.id))
              .map((row) => {
                if (!completed.has(row.id)) return row
                return { ...row, dataSize: undefined, cacheSize: undefined }
              })
            return { user, rows }
          })
        }
        return result.summary
      } catch (e) {
        invalidate()
        throw e
      } finally {
        unsubscribe()
        setProgress(undefined)
      }
    })
  }
  function install(options: InstallOptions, files?: File[]) {
    if (!user || reading) return
    return perform(async () => {
      const unsubscribe = watchProgress(user)
      try {
        const apks = files?.filter((file) => /\.apks?$/i.test(file.name))
        if (apks && !apks.length) throw Error('请拖入 APK 或 APKS 文件')
        if (options.split && files && apks?.length !== files.length) throw Error('合并安装仅支持 APK 文件')
        const result = apks
          ? await bridge.installDrop(serial, user, apks, options)
          : await bridge.run(serial, 'install', JSON.stringify(options), user)
        if (typeof result === 'string') return result
        report(user, result)
        return result.summary
      } catch (e) {
        reloadUser((n) => n + 1)
        throw e
      } finally {
        unsubscribe()
        setProgress(undefined)
      }
    }, true)
  }
  return {
    ...state,
    progress,
    reading,
    data,
    error: state.error || failure,
    install,
    operate,
    batch
  }
}
