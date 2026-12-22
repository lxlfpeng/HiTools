import assert from 'node:assert/strict'
import test from 'node:test'
import { generateIds } from '../src/renderer/src/features/ids/generate.ts'

for (const [type, pattern] of Object.entries({
  uuid4: /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  uuid1: /^[a-f0-9]{8}-[a-f0-9]{4}-1[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  nanoid: /^[A-Za-z0-9_-]{21}$/,
  cuid2: /^[a-z][a-z0-9]{23}$/,
  ulid: /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/,
  snowflake: /^[1-9]\d{17,18}$/,
  objectId: /^[a-f0-9]{24}$/
})) {
  test(type + ' returns 1000 distinct IDs in the requested format', () => {
    const ids = generateIds(type, 1000)
    assert.equal(ids.length, 1000)
    assert.equal(new Set(ids).size, 1000)
    for (const id of ids) assert.match(id, pattern)
    if (type === 'ulid') assert.deepEqual(ids, ids.toSorted())
  })
}

test('batch size must be an integer between 1 and 1000', () => {
  for (const n of [NaN, 0, -1, 1.1, 1001, Infinity]) assert.throws(() => generateIds('uuid4', n), RangeError)
})

test('ObjectId embeds Unix seconds, a stable process field and a wrapping counter', () => {
  const start = Math.floor(Date.now() / 1000)
  const [a, b] = generateIds('objectId', 2)
  const seconds = parseInt(a.slice(0, 8), 16)
  assert.ok(seconds >= start && seconds <= Date.now() / 1000)
  assert.equal(a.slice(8, 18), b.slice(8, 18))
  assert.equal((parseInt(a.slice(-6), 16) + 1) % 0x1000000, parseInt(b.slice(-6), 16))
})

test('Snowflake preserves all bits and advances across batches, clock rollback and sequence overflow', (t) => {
  const now = Date.now() + 10000
  t.mock.method(Date, 'now', () => now)
  const first = BigInt(generateIds('snowflake', 1)[0])
  assert.equal((first >> 22n) + 1288834974657n, BigInt(now))
  assert.equal(first & 4095n, 0n)
  Date.now.mock.mockImplementation(() => now - 10)
  const ids = Array.from({ length: 5 }, () => generateIds('snowflake', 1000))
    .flat()
    .map(BigInt)
  assert.equal(ids[0], first + 1n)
  assert.equal(ids[4095], first + (1n << 22n))
  assert.ok(ids.every((id, index) => !index || id > ids[index - 1]))
})
