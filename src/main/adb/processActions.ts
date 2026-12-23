import type { AdbResults, ProcessRow } from '../../shared/adb'
import type { client } from './client'
import { launcher } from './packageActions'
import { quote } from './protocol'

type Device = ReturnType<typeof client>

// The file browser uses run-as for debuggable apps under /data/data. Never
// substitute user 0's directory for a different Android profile.
function dataPath(user: string, pkg: string) {
  return (user === '0' ? '/data/data/' : '/data/user/' + user + '/') + pkg
}

// Field 22 follows the parenthesized comm, which may itself contain spaces and parentheses.
function startTime(pid: number) {
  return 'stat=$(cat /proc/' + pid + '/stat) || exit 1; set -- ${stat##*) }; '
}

export async function signalAccess(adb: Device, user: string, row: ProcessRow) {
  if (
    !row.pkg ||
    !row.uid ||
    Number(row.uid) % 100000 < 10000 ||
    !Number.isSafeInteger(row.pid) ||
    row.pid <= 1
  )
    return
  const path = dataPath(user, row.pkg)
  const probe = 'kill -0 ' + row.pid + ' || exit 1; ' + startTime(row.pid) + 'echo "${20}"'
  const start = await adb.fileShell(path, probe).catch(() => '')
  if (!/^\d+$/.test(start)) return
  // Recheck the lifetime in the same shell, immediately before sending SIGTERM.
  const command =
    startTime(row.pid) +
    '[ "${20}" = ' +
    quote(start) +
    ' ] || { echo 进程已变化 >&2; exit 1; }; kill -TERM ' +
    row.pid
  return adb.fileCommand(path, command)
}

export async function processInfo(
  adb: Device,
  user: string,
  row: ProcessRow
): Promise<AdbResults['processInfo']> {
  const path = row.pkg && dataPath(user, row.pkg)
  const [status, entry, readable, signal] = await Promise.all([
    adb.shell('cat /proc/' + row.pid + '/status').catch(() => ''),
    row.pkg && launcher(adb, user, row.pkg).catch(() => undefined),
    path &&
      adb.fileShell(path, 'cd ' + quote(path) + ' && [ -r . ] && [ -x . ] && echo readable').catch(() => ''),
    signalAccess(adb, user, row)
  ])
  const threads = status.match(/^Threads:\s*(\d+)/m)?.[1]
  const parent = status.match(/^PPid:\s*(\d+)/m)?.[1]
  return {
    threads: threads ? Number(threads) : undefined,
    parent: parent ? Number(parent) : undefined,
    state: status.match(/^State:\s*(.+)$/m)?.[1],
    path: readable === 'readable' ? path : undefined,
    canLaunch: !!entry,
    canEnd: !!signal
  }
}
