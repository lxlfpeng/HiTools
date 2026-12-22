import { createConnection, type NetConnectOpts } from 'node:net'

export function serverEndpoint(env = process.env): NetConnectOpts {
  const spec = env.ADB_SERVER_SOCKET
  const loopback = '127.0.0.1'
  let host = env.ANDROID_ADB_SERVER_ADDRESS || loopback
  let port = env.ANDROID_ADB_SERVER_PORT || '5037'
  if (spec) {
    if (spec.startsWith('localfilesystem:')) return { path: spec.slice('localfilesystem:'.length) }
    if (spec.startsWith('localabstract:')) return { path: '\0' + spec.slice('localabstract:'.length) }
    const tcp = spec.match(/^tcp:(?:(\[[^\]]+\]|[^:]+):)?(\d+)$/)
    if (!tcp) throw Error('无法检查 ADB_SERVER_SOCKET 指定的服务，请检查 ADB 服务地址')
    host = tcp[1] || loopback
    port = tcp[2]
  }
  if (!/^\d+$/.test(port) || +port < 1 || +port > 65535) throw Error('无效的 ADB 服务端口')
  return { host: host.replace(/^\[|\]$/g, ''), port: +port }
}

// Even "adb devices" can kill an incompatible server. Read host:version directly
// first. Only a missing listener permits the CLI to start a new server.
export function checkServer(protocol: number, endpoint = serverEndpoint()) {
  return new Promise<void>((resolve, reject) => {
    const socket = createConnection(endpoint)
    let response = ''
    let connected = false
    const timer = setTimeout(() => finish('ADB 服务版本检查超时'), 2500)
    function finish(error?: string) {
      clearTimeout(timer)
      socket.destroy()
      if (error) reject(Error(error))
      else resolve()
    }
    socket.once('connect', () => {
      connected = true
      socket.write('000chost:version')
    })
    socket.once('error', (e: NodeJS.ErrnoException) => {
      if (!connected && (e.code === 'ECONNREFUSED' || e.code === 'ENOENT')) finish()
      else finish('无法检查 ADB 服务版本：' + e.message)
    })
    socket.once('end', () => finish('ADB 服务版本响应不完整'))
    socket.on('data', (chunk) => {
      response += chunk.toString('latin1')
      if (response.length < 12 && !response.startsWith('FAIL')) return
      if (!/^OKAY0004[0-9a-f]{4}$/i.test(response)) return finish('无法识别 ADB 服务版本')
      const version = parseInt(response.slice(8), 16)
      if (version !== protocol)
        return finish(
          `ADB 协议版本不兼容（客户端 ${protocol}，服务端 ${version}），请换用兼容的 ADB。为保留现有连接，未重启服务。`
        )
      finish()
    })
  })
}
