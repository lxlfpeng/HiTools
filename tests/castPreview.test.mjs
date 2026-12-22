import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pacedPreview } from '../src/renderer/src/features/adb/screencast/preview.ts'

function setup(t, write = async () => {}) {
  const rendered = [],
    held = new Set(),
    callbacks = new Map(),
    errors = []
  let id = 0
  const preview = pacedPreview(
    {
      setSize() {},
      async draw(frame) {
        rendered.push(frame.id)
        await write()
      }
    },
    (err) => errors.push(err),
    (cb) => {
      callbacks.set(++id, cb)
      return id
    },
    (id) => callbacks.delete(id)
  )
  function push(id) {
    preview.draw({
      clone() {
        const frame = {
          id,
          close() {
            assert.ok(held.delete(frame))
          }
        }
        held.add(frame)
        return frame
      }
    })
  }
  async function tick() {
    assert.ok(callbacks.size <= 1)
    const batch = [...callbacks.values()]
    callbacks.clear()
    for (const cb of batch) cb()
    await new Promise((resolve) => setImmediate(resolve))
  }
  t.after(() => {
    preview.dispose()
    assert.equal(held.size, 0)
    assert.equal(callbacks.size, 0)
  })
  return { push, tick, rendered, preview, held, errors }
}

test('同一刷新周期到达的两帧分两次显示，静止后也交付末帧', async (t) => {
  const { push, tick, rendered, preview } = setup(t)
  preview.setSize(540, 1080)
  push(0)
  await tick()
  push(1)
  preview.setSize(540, 1080)
  push(2)
  await tick()
  assert.deepEqual(rendered, [0, 1])
  await tick()
  assert.deepEqual(rendered, [0, 1, 2])
})

test('预览阻塞时限制待显示帧数，恢复后优先显示近帧', async (t) => {
  const deferred = Promise.withResolvers()
  const { push, tick, rendered, held } = setup(t, () => deferred.promise)
  push(1)
  await tick()
  for (let i = 2; i <= 40; i++) push(i)
  await tick()
  assert.deepEqual(rendered, [1])
  assert.ok(held.size <= 4)
  deferred.resolve()
  for (let i = 0; i < 4; i++) await tick()
  assert.equal(rendered.at(-1), 40)
  assert.ok(rendered[1] >= 38)
})

test('旋转清掉旧尺寸，退出取消预览并释放待显示帧', async (t) => {
  const { push, tick, rendered, preview, held } = setup(t)
  preview.setSize(540, 1080)
  push(0)
  await tick()
  push(1)
  preview.setSize(1080, 540)
  push(2)
  await tick()
  push(3)
  preview.dispose()
  push(4)
  await tick()
  assert.deepEqual(rendered, [0, 2])
  assert.equal(held.size, 0)
})

test('预览写入失败时报告错误并释放帧', async (t) => {
  const { push, tick, errors, held } = setup(t, async () => {
    throw Error('writer closed')
  })
  push(1)
  push(2)
  await tick()
  assert.match(errors[0].message, /writer closed/)
  assert.equal(held.size, 0)
})

test('窗口刷新暂停时仍然交付首帧以完成连接', async (t) => {
  const { push, rendered, preview } = setup(t)
  preview.setSize(540, 1080)
  push(1)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(rendered, [1])
})
