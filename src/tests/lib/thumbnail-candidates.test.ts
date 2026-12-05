import {
  distanceFromVisibleRange,
  thumbnailCandidateFor,
  thumbnailCandidatesInRange,
  thumbnailPriority,
  type GraphicalThumbnailRange,
} from '@/lib/thumbnail-candidates'
import type { DirectoryEntry } from '@/lib/types/ipc'
import { fileEntry } from '@/tests/utils/entry-fixtures'

const MODIFIED_AT = '2026-01-02T03:04:05Z'
const MODIFIED_UNIX_SECONDS = 1767323045
const VISIBLE_START = 2
const VISIBLE_MIDDLE = 3
const VISIBLE_END = 4
const BELOW_VISIBLE_ROW = 5
const PREFETCH_END = 6
const DISTANCE_TWO = 2

function range(direction: GraphicalThumbnailRange['direction']): GraphicalThumbnailRange {
  return {
    visibleStart: VISIBLE_START,
    visibleEnd: VISIBLE_END,
    prefetchStart: 0,
    prefetchEnd: PREFETCH_END,
    direction: direction,
  }
}

function file(name: string, overrides: Partial<DirectoryEntry> = {}): DirectoryEntry {
  return fileEntry(`/photos/${name}`, {
    id: name,
    sizeBytes: 100,
    typeLabel: 'Image',
    modifiedAt: MODIFIED_AT,
    ...overrides,
  })
}

describe('thumbnailPriority', () => {
  it('ranks visible rows first, then rows ahead of the scroll direction', () => {
    expect(thumbnailPriority(VISIBLE_MIDDLE, range('down'))).toBe('visible')
    expect(thumbnailPriority(BELOW_VISIBLE_ROW, range('down'))).toBe('ahead')
    expect(thumbnailPriority(1, range('down'))).toBe('behind')
    expect(thumbnailPriority(1, range('up'))).toBe('ahead')
    expect(thumbnailPriority(BELOW_VISIBLE_ROW, range('up'))).toBe('behind')
  })
})

describe('distanceFromVisibleRange', () => {
  it('orders visible rows from the top and others by distance from the window', () => {
    expect(distanceFromVisibleRange(VISIBLE_START, range('down'))).toBe(0)
    expect(distanceFromVisibleRange(VISIBLE_END, range('down'))).toBe(DISTANCE_TWO)
    expect(distanceFromVisibleRange(0, range('down'))).toBe(DISTANCE_TWO)
    expect(distanceFromVisibleRange(PREFETCH_END, range('down'))).toBe(DISTANCE_TWO)
  })
})

describe('thumbnailCandidateFor', () => {
  it('builds a request for a sized, dated file', () => {
    expect(thumbnailCandidateFor(file('a.png'), VISIBLE_MIDDLE, range('down'))).toEqual({
      path: '/photos/a.png',
      modifiedUnixSeconds: MODIFIED_UNIX_SECONDS,
      sizeBytes: 100,
      isDirectory: false,
      priority: 'visible',
      order: 1,
    })
  })

  it('skips folders, unsized files, undated files and unparseable dates', () => {
    expect(
      thumbnailCandidateFor(file('dir', { isDir: true }), VISIBLE_MIDDLE, range('down')),
    ).toBeNull()
    expect(
      thumbnailCandidateFor(file('b', { sizeBytes: null }), VISIBLE_MIDDLE, range('down')),
    ).toBeNull()
    expect(
      thumbnailCandidateFor(file('c', { modifiedAt: null }), VISIBLE_MIDDLE, range('down')),
    ).toBeNull()
    expect(
      thumbnailCandidateFor(file('d', { modifiedAt: 'never' }), VISIBLE_MIDDLE, range('down')),
    ).toBeNull()
  })
})

describe('thumbnailCandidatesInRange', () => {
  it('requests every eligible file in the prefetch window with its absolute index', () => {
    const entries = [file('0'), file('1', { isDir: true }), file('2'), file('3'), file('4')]
    const candidates = thumbnailCandidatesInRange(entries, {
      visibleStart: VISIBLE_START,
      visibleEnd: VISIBLE_START,
      prefetchStart: 1,
      prefetchEnd: VISIBLE_MIDDLE,
      direction: 'stationary',
    })
    expect(candidates.map((candidate) => [candidate.path, candidate.priority])).toEqual([
      ['/photos/2', 'visible'],
      ['/photos/3', 'ahead'],
    ])
  })
})
