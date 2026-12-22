import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { generatePassword } from '../src/renderer/src/features/password/generate.ts'

const words = readFileSync('src/renderer/src/features/password/agwordlist.txt', 'utf8').trim().split(/\r?\n/)
const random = {
  mode: 'random',
  length: 20,
  groups: ['lower', 'upper', 'digits', 'symbols'],
  excludeSimilar: true
}

test('random passwords contain every selected group and omit ambiguous characters', () => {
  for (const length of [8, 20, 128]) {
    const { value } = generatePassword({ ...random, length }, words)
    assert.equal(value.length, length)
    assert.match(value, /^[a-zA-Z0-9!@.\-_*]+$/)
    for (const required of [/[a-z]/, /[A-Z]/, /\d/, /[!@.\-_*]/]) assert.match(value, required)
    assert.doesNotMatch(value, /[0O1Il5S]/)
  }
})

test('disabled groups are excluded and entropy counts only valid passwords', () => {
  const { value, bits } = generatePassword(
    {
      ...random,
      groups: ['upper', 'digits'],
      length: 8,
      excludeSimilar: false
    },
    words
  )
  assert.match(value, /^[A-Z0-9]{8}$/)
  assert.match(value, /[A-Z]/)
  assert.match(value, /\d/)
  assert.equal(bits, Math.log2(36 ** 8 - 26 ** 8 - 10 ** 8))
  const digits = generatePassword({ ...random, groups: ['digits'] }, words)
  assert.match(digits.value, /^[2346789]{20}$/)
})

test('PIN rejects the biased tail of 32-bit samples and preserves leading zeroes', (t) => {
  const draws = [0xffffffff, 0, 1, 5, 9]
  t.mock.method(crypto, 'getRandomValues', (array) => {
    for (let i = 0; i < array.length; i++) array[i] = draws.shift() ?? 0
    return array
  })
  const { value, bits } = generatePassword({ mode: 'pin', length: 4 }, words)
  assert.equal(value, '0159')
  assert.equal(bits, Math.log2(10000))
})

test('memorable passwords draw from distinct offline words with the requested separator and case', () => {
  assert.ok(words.length > 16000)
  const dictionary = new Set(words)
  assert.equal(dictionary.size, words.length)
  assert.ok(words.every((word) => /^[a-z]+$/.test(word)))
  for (const [separator, capitalize] of [
    ['-', false],
    [' ', true],
    ['.', false],
    ['_', true]
  ]) {
    const { value, bits } = generatePassword({ mode: 'memorable', length: 6, separator, capitalize }, words)
    const parts = value.split(separator)
    assert.equal(parts.length, 6)
    for (const part of parts) {
      assert.match(part, capitalize ? /^[A-Z][a-z]*$/ : /^[a-z]+$/)
      assert.ok(dictionary.has(part.toLowerCase()))
    }
    assert.ok(Math.abs(bits - 6 * Math.log2(words.length)) < 1e-10)
  }
})

test('invalid lengths and empty character selections fail before generation', () => {
  for (const recipe of [
    { ...random, groups: [] },
    { ...random, length: 7 },
    { ...random, length: 129 },
    { mode: 'pin', length: 3 },
    { mode: 'pin', length: 4.5 },
    { mode: 'memorable', length: 0, separator: '-', capitalize: false }
  ])
    assert.throws(() => generatePassword(recipe, words), RangeError)
})

test('failure of the secure random source never falls back to insecure output', (t) => {
  t.mock.method(crypto, 'getRandomValues', () => {
    throw new Error('unavailable')
  })
  assert.throws(() => generatePassword(random, words), /unavailable/)
})

test('a broken source that only returns rejected draws stops instead of hanging', (t) => {
  let retries = 0
  t.mock.method(crypto, 'getRandomValues', (array) => {
    if (++retries > 1000) throw new Error('unbounded sampling')
    return array.fill(0xffffffff)
  })
  assert.throws(() => generatePassword({ mode: 'pin', length: 6 }, words), /生成失败/)
})

test('candidates missing required groups are discarded, with a bounded retry count', (t) => {
  t.mock.method(crypto, 'getRandomValues', (array) => array.fill(0))
  assert.throws(() => generatePassword(random, words), /生成失败/)
})
