import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import type { Package } from '../../shared/adb'
import type { client } from './client'
import { freezeHeader, frozenPackages, packageId, packageReader, packageStorage } from './protocol'

type Adb = ReturnType<typeof client>
type Session = {
  proc: ReturnType<Adb['streamFile']>['proc']
  lines: AsyncIterator<string>
}

// One private shell per connected device. Requests share its stdin/stdout and must
// consume exactly one END marker before the next request can start.
export function packageService(adb: Adb, dex: string) {
  let session: Session | undefined
  let closed = false
  let queue = Promise.resolve()

  function close() {
    closed = true
    session?.proc.stdin.end()
    session = undefined
  }

  async function connect() {
    if (session && session.proc.stdin.writable) return session
    const remote = '/data/local/tmp/hitools-' + randomUUID() + '.dex'
    await adb.text(['push', dex, remote])
    if (closed) {
      await adb.shell('rm -f ' + remote).catch(() => {})
      throw Error('应用读取已取消')
    }
    const { proc, finished } = adb.streamFile(
      "umask 077; trap 'rm -f " +
        remote +
        "' EXIT; chmod 444 " +
        remote +
        ' && CLASSPATH=' +
        remote +
        ' app_process / dev.hitools.device.Apps'
    )
    const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
    const release = () => {
      if (session?.proc === proc) session = undefined
    }
    void finished.then(release, release)
    proc.stdin.on('error', () => proc.kill())
    session = { proc, lines }
    return session
  }

  async function query(
    filter: string,
    user: string,
    cached: ReadonlyMap<string, Package>,
    batch?: (rows: Package[]) => void
  ) {
    if (closed) throw Error('应用读取已取消')
    const list = filter === 'all' || filter === 'user'
    if (!packageId.test(filter) || !/^\d+$/.test(user)) throw Error('无效的应用筛选条件')
    const stats =
      list && user === '0'
        ? adb
            .shell('dumpsys diskstats', 4000)
            .then(packageStorage)
            .catch(() => undefined)
        : undefined
    async function fallbackFreeze() {
      const command =
        'if [ -n "$(getprop ro.build.version.oplusrom)$(getprop ro.build.version.opporom)" ]; then ' +
        'dumpsys package ' +
        (list ? 'packages' : filter) +
        " | grep -E '^  Package \\[|^    User " +
        user +
        ": .*ofs='; else echo STANDARD; fi"
      const dump = await adb.shell(command, 5000).catch(() => '')
      return frozenPackages(dump, user)
    }
    try {
      const { proc, lines } = await connect()
      let reader: ReturnType<typeof packageReader> | undefined
      const keys = [...cached.values()]
        .filter(
          (a) => (a.icon || a.defaultIcon) && a.key && !/[\r\n]/.test(a.key) && (list || a.id === filter)
        )
        .map((a) => a.key + '\n')
      // diskstats is a delayed snapshot. For cleared owner packages only,
      // ask the resident service for live usage in the same inventory pass.
      if (list && user === '0') for (const id of adb.clearedUsage) keys.push('usage ' + id + '\n')
      proc.stdin.write(user + ' ' + filter + '\n' + keys.join('') + '\n')
      const timer = setTimeout(() => proc.kill(), 60000)
      try {
        while (true) {
          const { done, value } = await lines.next()
          if (done || value.startsWith('ERROR ')) throw Error('应用服务已中断')
          if (!reader) {
            if (value.startsWith('FREEZE ')) {
              const lookup = freezeHeader(value, user) ?? (await fallbackFreeze())
              reader = packageReader(user, cached, batch, lookup)
              continue
            }
            if (!/^(APP|HIT|END|DEFAULT) /.test(value)) continue
            reader = packageReader(user, cached, batch, await fallbackFreeze())
          }
          reader.accept(value)
          if (value.startsWith('END ')) break
        }
      } finally {
        clearTimeout(timer)
      }
      const rows = reader.finish()
      const sizes = await stats
      if (sizes)
        for (const row of rows) {
          const usage = sizes.get(row.id)
          if (!usage) continue
          if (adb.clearedUsage.has(row.id)) row.appSize ??= usage.appSize
          else Object.assign(row, usage)
        }
      return rows
    } catch (e) {
      if (closed) throw e
      session?.proc.stdin.end()
      session = undefined
      // Restricted Android builds can refuse app_process. Keep a basic package list available.
      const [basic, frozen] = await Promise.all([adb.basicApps(filter, user), fallbackFreeze()])
      // Keep display metadata from this user only. Force a full read once the service recovers.
      return basic.map((row) => ({
        ...cached.get(row.id),
        ...row,
        frozen: row.enabled ? false : frozen(row.id),
        partial: true,
        key: undefined
      }))
    }
  }
  function read(...args: Parameters<typeof query>) {
    const result = queue.then(() => query(...args))
    queue = result.then(
      () => {},
      () => {}
    )
    return result
  }
  return { read, close }
}
