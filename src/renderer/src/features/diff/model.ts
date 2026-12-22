import diffSequence from '@jest/diff-sequences'

export type Side = 'left' | 'right'
export type Kind = 'same' | 'added' | 'removed' | 'modified'
export interface Line {
  number: number
  text: string
  spans?: [number, number][]
  first?: number
}
export interface Row {
  id: number
  left?: Line
  right?: Line
  kind: Kind
  foldable?: boolean
}
export interface Change {
  id: number
  left?: string
  right?: string
}
export function summary() {
  return { counts: { added: 0, removed: 0, modified: 0 }, changes: [] as Change[] }
}

// Myers gives runs of equal items. Pair the intervening items as edits,
// leaving a gap only for the excess lines on either side.
export function align<T>(a: T[], b: T[], pair: (left: number, right: number) => void) {
  let i = 0,
    j = 0
  function flush(endA: number, endB: number) {
    while (i < endA || j < endB) pair(i < endA ? i++ : -1, j < endB ? j++ : -1)
  }
  diffSequence(
    a.length,
    b.length,
    (x, y) => a[x] === b[y],
    (count, x, y) => {
      flush(x, y)
      for (let k = 0; k < count; k++) pair(i++, j++)
    }
  )
  flush(a.length, b.length)
}
