// Sampling and character sets follow 1Password/spg (see build/spg-LICENSE).
const alphabets = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@.-_*'
}
export type Group = keyof typeof alphabets
export type Recipe =
  | { mode: 'random'; length: number; groups: Group[]; excludeSimilar: boolean }
  | { mode: 'memorable'; length: number; separator: '-' | '_' | '.' | ' '; capitalize: boolean }
  | { mode: 'pin'; length: number }

export const limits = {
  random: { min: 8, max: 128 },
  memorable: { min: 3, max: 10 },
  pin: { min: 4, max: 12 }
}

function sample(pool: string | string[], length: number) {
  if (!pool.length) throw new RangeError('缺少可选字符或单词')
  // Only accept a whole multiple of the pool size, so every index has equal probability.
  const limit = Math.floor(2 ** 32 / pool.length) * pool.length
  const draws = new Uint32Array(length)
  const result: string[] = []
  for (let attempt = 0; attempt < 8; attempt++) {
    crypto.getRandomValues(draws)
    for (const draw of draws) {
      if (draw < limit) result.push(pool[draw % pool.length])
      if (result.length === length) return result
    }
  }
  throw new Error('生成失败，请重试')
}

// Inclusion-exclusion counts only strings containing every required group.
function possibilities(groups: string[], length: number, index = 0, size = 0): number {
  if (index === groups.length) return size ** length
  return (
    possibilities(groups, length, index + 1, size + groups[index].length) -
    possibilities(groups, length, index + 1, size)
  )
}

export function generatePassword(recipe: Recipe, words: string[]) {
  const { length, mode } = recipe
  const { min, max } = limits[mode]
  if (!Number.isInteger(length) || length < min || length > max) throw new RangeError('长度超出范围')
  if (mode === 'pin') {
    return { value: sample(alphabets.digits, length).join(''), bits: length * Math.log2(10) }
  }
  if (mode === 'memorable') {
    const parts = sample(words, length)
    const value = parts
      .map((word) => (recipe.capitalize ? word[0].toUpperCase() + word.slice(1) : word))
      .join(recipe.separator)
    return { value, bits: length * Math.log2(words.length) }
  }

  const groups = [...new Set(recipe.groups)].map((key) =>
    recipe.excludeSimilar ? alphabets[key].replace(/[0O1Il5S]/g, '') : alphabets[key]
  )
  if (!groups.length) throw new RangeError('至少选择一类字符')
  const pool = groups.join('')
  // Retry the whole candidate to preserve uniformity over all valid passwords.
  for (let attempt = 0; attempt < 128; attempt++) {
    const chars = sample(pool, length)
    if (groups.every((group) => chars.some((char) => group.includes(char)))) {
      return { value: chars.join(''), bits: Math.log2(possibilities(groups, length)) }
    }
  }
  throw new Error('生成失败，请重试')
}
