import { randomBytes } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import type { QrPairProgress, AdbResults } from '../../shared/adb'
import { devices } from './protocol.ts'

type Query = (args: string[], timeout: number, input?: string) => Promise<string>

// Only use resolved ADB endpoints for the requested instance, never a hostname
// supplied by a neighbouring service or the first phone on the network.
function endpoints(list: string, name: string, type: 'pairing' | 'connect') {
  const matches = new Set<string>()
  for (const line of list.split(/\r?\n/)) {
    const [instance, service, address] = line.trim().split(/\s+/)
    if (instance !== name || service?.replace(/(?:\.local)?\.?$/, '') !== '_adb-tls-' + type + '._tcp')
      continue
    const parts = address?.match(/^(\S+):(\d{1,5})$/)
    if (!parts || +parts[2] < 1 || +parts[2] > 65535) continue
    const host = parts[1]
    if (isIPv4(host) || (host.startsWith('[') && host.endsWith(']') && isIPv6(host.slice(1, -1))))
      matches.add(address)
  }
  return [...matches]
}

async function waitForConnection(query: Query, host: string, guid: string, signal: AbortSignal) {
  const started = Date.now()
  let tried = false
  const instance = guid + '._adb-tls-connect._tcp'
  while (Date.now() - started < 10000) {
    signal.throwIfAborted()
    const online = devices(await query(['devices', '-l'], 3000)).filter((d) => d.state === 'device')
    const automatic = online.find((d) => d.serial === instance || d.serial === instance + '.')
    if (automatic) return automatic.serial
    const addresses = endpoints(await query(['mdns', 'services'], 3000), guid, 'connect').filter((a) =>
      a.startsWith(host + ':')
    )
    if (addresses.length === 1) {
      const address = addresses[0]
      if (online.some((d) => d.serial === address)) return address
      // Give the ADB server a chance to connect first. Never retry pairing or guess a port.
      if (!tried && Date.now() - started >= 1500) {
        tried = true
        signal.throwIfAborted()
        await query(['connect', address], 4000)
      }
    }
    await delay(750, undefined, { signal })
  }
}

export async function pairViaQr(
  query: Query,
  report: (progress: QrPairProgress) => void,
  signal: AbortSignal,
  lifetime = 120000
): Promise<AdbResults['qrPair']> {
  signal.throwIfAborted()
  const name = 'studio-' + randomBytes(8).toString('base64url').slice(0, 10)
  const password = randomBytes(12).toString('base64url')
  const expiresAt = Date.now() + lifetime
  report({ stage: 'waiting', payload: 'WIFI:T:ADB;S:' + name + ';P:' + password + ';;', expiresAt })
  const expired = () => Error('二维码已过期，请刷新后重新扫码')
  while (true) {
    signal.throwIfAborted()
    if (Date.now() >= expiresAt) throw expired()
    let services
    try {
      services = await query(['mdns', 'services'], 4000)
      if (/^(?:adb: )?(?:unknown command|unsupported|not supported|error:|failed to)/im.test(services))
        throw Error()
    } catch {
      signal.throwIfAborted()
      throw Error('无法使用 ADB 的 mDNS 发现服务，请检查 ADB 版本或使用配对码')
    }
    signal.throwIfAborted()
    if (Date.now() >= expiresAt) throw expired()
    const matches = endpoints(services, name, 'pairing')
    if (matches.length > 1) throw Error('发现多个配对地址，请刷新二维码后只用一台手机扫码')
    if (!matches.length) {
      await delay(Math.min(1000, expiresAt - Date.now()), undefined, { signal })
      continue
    }
    const address = matches[0]
    const host = address.slice(0, address.lastIndexOf(':'))
    report({ stage: 'pairing' })
    let reply
    try {
      reply = await query(['pair', address], 20000, password + '\n')
      if (!/Successfully paired to /i.test(reply)) throw Error()
    } catch {
      // Never forward the raw process output; some ADB builds echo stdin.
      signal.throwIfAborted()
      throw Error('配对失败，请保持手机无线调试开启，刷新二维码后重试')
    }
    signal.throwIfAborted()
    const guid = reply.match(/\[guid=([^\]\s]+)\]/i)?.[1]
    if (!guid) return { host }
    report({ stage: 'connecting' })
    try {
      const serial = await waitForConnection(query, host, guid, signal)
      if (serial) return { host, serial }
    } catch {
      signal.throwIfAborted()
    }
    // Pairing has succeeded even if mDNS does not expose the connection port.
    return { host }
  }
}
