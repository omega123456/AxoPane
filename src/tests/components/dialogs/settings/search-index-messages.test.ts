import { describe, expect, it } from 'vitest'
import {
  addedPaths,
  focusAfterAdd,
  focusAfterRemove,
  messagesForOutcomes,
  removalMessages,
} from '@/components/dialogs/settings/search-index-messages'

const FIRST_PATH = '/Users/alex/a'
const SECOND_PATH = '/Users/alex/b'
const THIRD_PATH = '/Users/alex/c'

describe('search-index-messages', () => {
  it('counts every adding outcome and focuses the last one', () => {
    const outcomes = [
      { path: FIRST_PATH, outcome: 'added' as const },
      { path: SECOND_PATH, outcome: 'notFound' as const },
      { path: THIRD_PATH, outcome: 'mergedChildren' as const, mergedCount: 1 },
    ]

    expect(addedPaths(outcomes)).toEqual([FIRST_PATH, THIRD_PATH])
    expect(focusAfterAdd(outcomes)).toBe(THIRD_PATH)
    expect(messagesForOutcomes(outcomes)).toEqual([
      { tone: 'info', text: 'Added 2 folders.' },
      { tone: 'danger', text: `${SECOND_PATH} doesn't exist.` },
      {
        tone: 'info',
        text: 'c already contained an excluded folder, so the list now shows only c.',
      },
    ])
  })

  it('shows repeated messages once', () => {
    const outcomes = [
      { path: SECOND_PATH, outcome: 'notFound' as const },
      { path: SECOND_PATH, outcome: 'notFound' as const },
    ]

    expect(messagesForOutcomes(outcomes)).toEqual([
      { tone: 'danger', text: `${SECOND_PATH} doesn't exist.` },
    ])
  })

  it('focuses a duplicate row, or nothing when nothing was added', () => {
    expect(focusAfterAdd([{ path: FIRST_PATH, outcome: 'duplicate', detail: SECOND_PATH }])).toBe(
      SECOND_PATH,
    )
    expect(focusAfterAdd([{ path: FIRST_PATH, outcome: 'duplicate' }])).toBe(FIRST_PATH)
    expect(focusAfterAdd([{ path: FIRST_PATH, outcome: 'rootRejected' }])).toBeNull()
    expect(focusAfterAdd([])).toBeNull()
    expect(messagesForOutcomes([])).toEqual([])
  })

  it('names the covering folder, falling back to the path itself', () => {
    expect(messagesForOutcomes([{ path: FIRST_PATH, outcome: 'insideExisting' }])).toEqual([
      {
        tone: 'info',
        text: 'Already inside a, which is excluded. Remove that exclusion to index this folder.',
      },
    ])
  })

  it('focuses the next row after a removal, then the previous, then the path field', () => {
    expect(focusAfterRemove([FIRST_PATH, SECOND_PATH, THIRD_PATH], FIRST_PATH)).toBe(SECOND_PATH)
    expect(focusAfterRemove([FIRST_PATH, SECOND_PATH, THIRD_PATH], THIRD_PATH)).toBe(SECOND_PATH)
    expect(focusAfterRemove([FIRST_PATH], FIRST_PATH)).toBeNull()
    expect(focusAfterRemove([FIRST_PATH], SECOND_PATH)).toBeNull()
    expect(removalMessages(SECOND_PATH)).toEqual([
      { tone: 'info', text: 'Removed b. Updating the index in the background.' },
    ])
  })
})
