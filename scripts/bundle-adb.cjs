const { createHash, randomUUID } = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { chmod, mkdir, readFile, rename, rm } = require('node:fs/promises')
const { createWriteStream } = require('node:fs')
const { pipeline } = require('node:stream/promises')
const { join } = require('node:path')
const { fromBufferPromise } = require('yauzl')

const version = '37.0.1'
const hashes = {
  darwin: 'ee39ad5967e95c2a07f04dbcbde96b1a0c916ba376096db5d2f498b7727a5d1d',
  linux: 'd230f13842f60f782a8645f9c813f8f845bf36089ea7289f28c48f17979313f1',
  win: '45f4d63113e895ebde0c90f194099a4676b6ac653bd28d54314a9e022bbc1a99'
}
const build = join(__dirname, '..', 'build')

async function archive(system) {
  const name = `platform-tools_r${version}-${system}.zip`
  const cache = join(build, '.adb-cache')
  const file = join(cache, name)
  const valid = (data) => createHash('sha256').update(data).digest('hex') === hashes[system]
  const override = process.env.HITOOLS_PLATFORM_TOOLS_ZIP
  const data = await readFile(override || file).catch((error) => {
    if (override || error.code !== 'ENOENT') throw error
  })
  if (data && valid(data)) return data
  if (override) throw Error(name + ' SHA-256 校验失败')
  await mkdir(cache, { recursive: true })
  const temp = file + '.' + randomUUID()
  try {
    await promisify(execFile)('curl', [
      '-fsSL',
      '--retry',
      '3',
      '--max-time',
      '300',
      '-o',
      temp,
      'https://dl.google.com/android/repository/' + name
    ])
    const bytes = await readFile(temp)
    if (!valid(bytes)) throw Error(name + ' SHA-256 校验失败')
    await rename(temp, file)
    return bytes
  } finally {
    await rm(temp, { force: true })
  }
}

async function bundle(platform, arch, resources) {
  const system = platform === 'win32' ? 'win' : platform
  if (
    !Object.hasOwn(hashes, system) ||
    (arch !== 'x64' && !(system === 'darwin' && ['arm64', 'universal'].includes(arch)))
  )
    throw Error(`没有适用于 ${platform}-${arch} 的内置 ADB`)
  const dir = join(resources, 'adb', platform)
  const exe = system === 'win' ? 'adb.exe' : 'adb'
  const names = new Set([exe, 'NOTICE.txt', 'source.properties'])
  if (system === 'win')
    for (const dll of ['AdbWinApi.dll', 'AdbWinUsbApi.dll', 'libwinpthread-1.dll']) names.add(dll)
  const zip = await fromBufferPromise(await archive(system))
  try {
    await mkdir(dir, { recursive: true })
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName.slice('platform-tools/'.length)
      if (entry.fileName !== 'platform-tools/' + name || !names.delete(name)) continue
      await pipeline(await zip.openReadStreamPromise(entry), createWriteStream(join(dir, name)))
    }
    if (names.size) throw Error('Platform Tools 缺少 ' + [...names].join(', '))
    await chmod(join(dir, exe), 0o755)
    console.log(`ADB ${version} (${platform}-${arch}) → ${dir}`)
  } finally {
    zip.close()
  }
}

// afterPack runs before code signing. Cross-builds must use the target, not the build host.
module.exports = ({ packager, appOutDir, electronPlatformName, arch }) =>
  bundle(electronPlatformName, require('electron-builder').Arch[arch], packager.getResourcesDir(appOutDir))

if (require.main === module) {
  bundle(process.argv[2] || process.platform, process.argv[3] || process.arch, build).catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
}
