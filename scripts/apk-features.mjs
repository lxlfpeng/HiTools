import { readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { encodePack, decodePack, parseAntiSource, parsePackSource } from '../src/main/apkSources.ts'
const root = process.argv[2] || '../ApkCheckPack'
const [revision, stamp] = execFileSync('git', ['-C', root, 'log', '-1', '--format=%H %ct'], {
  encoding: 'utf8'
})
  .trim()
  .split(' ')
for (const kind of ['pack', 'anti']) {
  const source = await readFile(join(root, 'pkg', kind, 'data.go'), 'utf8')
  const data = kind === 'pack' ? parsePackSource(source) : parseAntiSource(source)
  const pack = encodePack(kind, { revision, version: Number(stamp) }, data)
  console.log(kind, decodePack(kind, pack).length)
  await writeFile('build/apk-rules/' + kind + '.json', JSON.stringify(pack) + '\n')
}
