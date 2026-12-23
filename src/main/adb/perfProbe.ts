import { memoryDetails, uidTraffic } from './perfMetrics.ts'
import { packageId } from './protocol.ts'
import type { ProcessRow } from '../../shared/adb'

type Shell = (cmd: string, timeout: number) => Promise<string>

// All variable shell operands here are validated package names or numeric IDs.
export function appProbe(shell: Shell) {
  let fullMemory = false
  let detailedNetwork = false
  let retryNetwork = 0

  async function read(
    group: ProcessRow[],
    user: string,
    pkg: string | undefined,
    heap: boolean,
    net: boolean
  ) {
    const uid = group[0].uid
    const commands = []
    if (pkg && packageId.test(pkg))
      commands.push('echo __GFX__; dumpsys gfxinfo ' + pkg + ' framestats 2>/dev/null')
    if (net && uid && /^\d+$/.test(uid) && performance.now() >= retryNetwork) {
      // Filter on the device. Older kernels expose qtaguid, newer ones expose BPF totals.
      const dump = detailedNetwork ? 'dumpsys netstats detail' : 'dumpsys netstats'
      commands.push(
        'echo __NET__; if [ -r /proc/net/xt_qtaguid/stats ]; then grep -E "^[0-9]+ +[^ ]+ +0x0+ +' +
          uid +
          ' " /proc/net/xt_qtaguid/stats; else ' +
          dump +
          ' 2>/dev/null | sed -n "/^ *mAppUidStatsMap: *$/,/^ *mStatsMapA:/ { /^ *mAppUidStatsMap:/p; /^ *uid /p; /^ *' +
          uid +
          ' /p; }"; fi'
      )
    }
    if (heap)
      for (const row of group) {
        if (!Number.isSafeInteger(row.pid) || row.pid <= 0) throw Error('无效的进程编号')
        commands.push(
          'echo __MEM' +
            row.pid +
            '__; dumpsys meminfo ' +
            (fullMemory ? '' : '-s ') +
            row.pid +
            ' 2>/dev/null'
        )
      }
    if (!commands.length) return { verified: false }
    commands.push('echo __PROFILE__; am get-current-user')
    const raw = await shell(commands.join('; '), Math.min(15000, 5000 + (heap ? group.length * 500 : 0)))
    const blocks = raw.split(/^__(GFX|NET|MEM\d+|PROFILE)__\r?\n/m)
    const data = new Map<string, string>()
    for (let i = 1; i < blocks.length; i += 2) data.set(blocks[i], blocks[i + 1])
    if (data.get('PROFILE')?.trim() !== user) throw Error('Android 用户已切换或读取中断，请重新选择应用')
    const network = data.get('NET')
    if (network != null && !network.trim()) {
      if (detailedNetwork) retryNetwork = performance.now() + 30000
      detailedNetwork = true
    }
    const dumps = heap
      ? group.map((r) => {
          const dump = data.get('MEM' + r.pid) ?? ''
          const header = dump.match(/MEMINFO in pid (\d+) \[([^\]]+)\]/)
          return header && (+header[1] !== r.pid || header[2] !== r.name) ? '' : dump
        })
      : []
    const memory = memoryDetails(dumps)
    if (heap && memory.pss == null) fullMemory = true
    return {
      verified: true,
      gfx: data.get('GFX'),
      traffic: network && uid ? uidTraffic(network, +uid) : undefined,
      memory
    }
  }
  return read
}
