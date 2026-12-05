import {
  lookupOwnProperty,
  moveItem,
  withKeyFlags,
  withoutKey,
  withoutKeys,
} from '@/lib/collections'

describe('withKeyFlags', () => {
  it('adds flagged keys and removes unflagged ones without mutating the input', () => {
    const original = { kept: true as const, removed: true as const }
    expect(withKeyFlags(original, ['added'], true)).toEqual({
      kept: true,
      removed: true,
      added: true,
    })
    expect(withKeyFlags(original, ['removed'], false)).toEqual({ kept: true })
    expect(original).toEqual({ kept: true, removed: true })
  })
})

const THIRD_INDEX = 2
const FOURTH_INDEX = 3
const SAMPLE_ANSWER = 42

describe('moveItem', () => {
  it('moves one item to a new index in a copy', () => {
    const items = ['a', 'b', 'c', 'd']
    expect(moveItem(items, 0, THIRD_INDEX)).toEqual(['b', 'c', 'a', 'd'])
    expect(moveItem(items, FOURTH_INDEX, 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(items).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('lookupOwnProperty', () => {
  it('reads own entries and ignores inherited properties', () => {
    const table: Partial<Record<string, number>> = { answer: SAMPLE_ANSWER }
    expect(lookupOwnProperty(table, 'answer')).toBe(SAMPLE_ANSWER)
    expect(lookupOwnProperty(table, 'missing')).toBeUndefined()
    expect(lookupOwnProperty(table, 'constructor')).toBeUndefined()
  })
})

describe('withoutKey / withoutKeys', () => {
  it('drops the named keys from a copy', () => {
    const original = { first: 1, second: 2, third: 3 }
    expect(withoutKey(original, 'second')).toEqual({ first: 1, third: 3 })
    expect(withoutKeys(original, ['first', 'third', 'missing'])).toEqual({ second: 2 })
    expect(original).toEqual({ first: 1, second: 2, third: 3 })
  })
})
