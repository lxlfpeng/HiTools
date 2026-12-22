import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareApks } from '../src/main/adb/screencast/apk.ts'

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cast-apk-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const temp = join(dir, 'temp')
  await mkdir(temp)
  const file = join(dir, 'demo.apk')
  await writeFile(file, 'before')
  return { file, temp, withCopies: await prepareApks([file]) }
}

test('确认后源文件改写或消失，安装前拒绝并清理临时文件', async (t) => {
  const { file, temp, withCopies } = await setup(t)
  await writeFile(file, 'changed')
  await assert.rejects(withCopies(temp, assert.fail), /文件已变化/)
  await unlink(file)
  await assert.rejects(withCopies(temp, assert.fail), /文件已变化/)
  assert.deepEqual(await readdir(temp), [])
})

test('安装时更换路径内容不会改变 ADB 读取的数据，安装失败也清理副本', async (t) => {
  const { file, temp, withCopies } = await setup(t)
  await assert.rejects(
    withCopies(temp, async ([copy]) => {
      await writeFile(file, 'after')
      assert.equal(await readFile(copy, 'utf8'), 'before')
      throw Error('安装失败')
    }),
    /安装失败/
  )
  assert.deepEqual(await readdir(temp), [])
})
