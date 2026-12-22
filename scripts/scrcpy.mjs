import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { server } from '../src/shared/screencast.ts'

const res = await fetch(
  'https://github.com/Genymobile/scrcpy/releases/download/v' +
    server.version +
    '/scrcpy-server-v' +
    server.version
)
if (!res.ok) throw Error('下载 scrcpy-server 失败 ' + res.status)
const jar = new Uint8Array(await res.arrayBuffer())
if (createHash('sha256').update(jar).digest('hex') !== server.sha256) throw Error('scrcpy-server 校验失败')
await writeFile(new URL('../build/scrcpy-server.jar', import.meta.url), jar)
