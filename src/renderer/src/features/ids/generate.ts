import { createId } from '@paralleldrive/cuid2'
import { nanoid } from 'nanoid'
import { monotonicFactory } from 'ulid'
import { v1 } from 'uuid'

const epoch = 1288834974657
const node = crypto.getRandomValues(new Uint16Array(1))[0] & 1023
let lastMillis = -1
let sequence = 0

function snowflake() {
  // Keep a logical clock across batches if the system clock goes backwards
  // or all 4096 sequence values in this millisecond have been used.
  const now = Date.now()
  if (now > lastMillis || sequence === 4095) {
    lastMillis = Math.max(now, lastMillis + 1)
    sequence = 0
  } else {
    sequence++
  }
  const elapsed = lastMillis - epoch
  if (elapsed < 0 || elapsed >= 2 ** 41) throw new RangeError('当前时间超出雪花算法的范围')
  return ((BigInt(elapsed) << 22n) | BigInt((node << 12) | sequence)).toString()
}

// BSON ObjectId: 4 bytes of Unix seconds, 5 random bytes per process, 3 bytes of counter.
const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) =>
  n.toString(16).padStart(2, '0')
).join('')
const processId = randomHex.slice(0, 10)
let counter = parseInt(randomHex.slice(10), 16)

function objectId() {
  const seconds = Math.floor(Date.now() / 1000) >>> 0
  counter = (counter + 1) & 0xffffff
  return seconds.toString(16).padStart(8, '0') + processId + counter.toString(16).padStart(6, '0')
}

const generators = {
  uuid4: () => crypto.randomUUID(),
  uuid1: v1,
  nanoid,
  cuid2: createId,
  ulid: monotonicFactory(),
  snowflake,
  objectId
}
export type IdType = keyof typeof generators

export function validCount(count: number) {
  return Number.isInteger(count) && count >= 1 && count <= 1000
}

export function generateIds(type: IdType, count: number): string[] {
  if (!validCount(count)) throw new RangeError('请输入 1 到 1000 之间的整数')
  const next: () => string = generators[type]
  return Array.from({ length: count }, () => next())
}
