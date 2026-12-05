import { describe, expect, it } from 'vitest'
import type { DirectoryEntry } from '@/lib/types/ipc'
import {
  MAX_RETAINED_PAGES,
  PaneEntryCollection,
  SESSION_PAGE_SIZE,
  pageIndexForRow,
} from '@/stores/panes/entry-collection'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

const FOUR_PAGES = 4
const LAST_ROW_OF_FIRST_PAGE = SESSION_PAGE_SIZE - 1
const LAST_ROW_OF_FOURTH_PAGE = SESSION_PAGE_SIZE * FOUR_PAGES - 1
const FOURTH_PAGE_INDEX = 3
const SPARSE_TOTAL_ROWS = 50_000
const SPARSE_MID_ROW = 25_000
const MID_PAGE_ROW = 250
const SHORT_LIST_ROWS = 10
const LAST_SHORT_LIST_ROW = SHORT_LIST_ROWS - 1
const TWO_PAGES = 2
const THREE_PAGES = 3
const FIVE_PAGES = 5
const EVICTION_EXTRA_PAGES = 5
const SCROLL_EXTRA_PAGES = 3
const SECOND_PAGE_INDEX = 2
const THIRD_PAGE_INDEX = 3
const FAR_SCROLL_START_PAGE = 5
const TWO_EXTRA_PAGES = 2
const SMALL_PAGE_SAMPLE = 2
const THREE_ENTRY_SAMPLE = 3
const UPDATED_ITEM_COUNT = 42

function entry(index: number): DirectoryEntry {
  const fileName = `file-${index}.txt`
  return {
    id: `entry-${index}`,
    name: fileName,
    path: windowsChildPath(TEST_ROOT, fileName),
    isDir: false,
    sizeBytes: 1,
    itemCount: null,
    typeLabel: 'TXT file',
    modifiedAt: null,
    createdAt: null,
    attributes: [],
    isHidden: false,
    isSystem: false,
  }
}

function pageEntries(pageIndex: number, count = SESSION_PAGE_SIZE): DirectoryEntry[] {
  const start = pageIndex * SESSION_PAGE_SIZE
  return Array.from({ length: count }, (_, offset) => entry(start + offset))
}

describe('PaneEntryCollection', () => {
  it('pageIndexForRow maps row index to the containing 500-row page', () => {
    expect(pageIndexForRow(0)).toBe(0)
    expect(pageIndexForRow(LAST_ROW_OF_FIRST_PAGE)).toBe(0)
    expect(pageIndexForRow(SESSION_PAGE_SIZE)).toBe(1)
    expect(pageIndexForRow(LAST_ROW_OF_FOURTH_PAGE)).toBe(FOURTH_PAGE_INDEX)
  })

  it('preserves total-row geometry independent of how many pages are loaded', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SPARSE_TOTAL_ROWS)

    expect(collection.totalRows).toBe(SPARSE_TOTAL_ROWS)
    expect(collection.loadedPageCount).toBe(0)
    expect(collection.loadedRowCount).toBe(0)
    // A row in an unloaded page is a legitimate sparse slot: undefined, not
    // an error and not a synthesized placeholder entry.
    expect(collection.entryAt(SPARSE_MID_ROW)).toBeUndefined()
  })

  it('installs a page and makes its rows addressable by row index, path, and id', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SESSION_PAGE_SIZE)
    collection.installPage(0, pageEntries(0))

    expect(collection.loadedPageCount).toBe(1)
    expect(collection.loadedRowCount).toBe(SESSION_PAGE_SIZE)
    expect(collection.entryAt(0)?.id).toBe('entry-0')
    expect(collection.entryAt(LAST_ROW_OF_FIRST_PAGE)?.id).toBe('entry-499')
    expect(collection.findRowIndexByPath(windowsChildPath(TEST_ROOT, 'file-250.txt'))).toBe(
      MID_PAGE_ROW,
    )
    expect(collection.findRowIndexById('entry-250')).toBe(MID_PAGE_ROW)
  })

  it('entryAt returns undefined for a row past totalRows', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SHORT_LIST_ROWS)
    collection.installPage(0, pageEntries(0, SHORT_LIST_ROWS))

    expect(collection.entryAt(LAST_SHORT_LIST_ROW)).toBeDefined()
    expect(collection.entryAt(SHORT_LIST_ROWS)).toBeUndefined()
    expect(collection.entryAt(-1)).toBeUndefined()
  })

  it('appending a page never re-copies earlier pages (O(page size), not O(total loaded))', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SESSION_PAGE_SIZE * THREE_PAGES)
    collection.installPage(0, pageEntries(0))
    const page0Entries = collection.pageEntries(0)
    const page1Entries = pageEntries(1)

    collection.installPage(1, page1Entries)

    // Page 0's stored array is the exact same reference after installing
    // page 1 — proof no `[...oldArray, ...newPage]`-style whole-collection
    // copy happened.
    expect(collection.pageEntries(0)).toBe(page0Entries)
    expect(collection.pageEntries(1)).toEqual(page1Entries)
  })

  it('retains at most MAX_RETAINED_PAGES (12) pages, evicting least-recently-used unpinned pages', () => {
    const collection = new PaneEntryCollection()
    const totalPages = MAX_RETAINED_PAGES + EVICTION_EXTRA_PAGES
    collection.setTotalRows(totalPages * SESSION_PAGE_SIZE)

    for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
      collection.installPage(pageIndex, pageEntries(pageIndex))
      expect(collection.loadedPageCount).toBeLessThanOrEqual(MAX_RETAINED_PAGES)
    }

    expect(collection.loadedPageCount).toBe(MAX_RETAINED_PAGES)
    // The oldest pages (0 and 1) should have been evicted first (pure LRU,
    // nothing pinned in this scenario).
    expect(collection.isPageLoaded(0)).toBe(false)
    expect(collection.isPageLoaded(1)).toBe(false)
    expect(collection.isPageLoaded(totalPages - 1)).toBe(true)
  })

  it('never evicts a pinned page even when it is the least recently used', () => {
    const collection = new PaneEntryCollection()
    const totalPages = MAX_RETAINED_PAGES + EVICTION_EXTRA_PAGES
    collection.setTotalRows(totalPages * SESSION_PAGE_SIZE)

    // Pin page 0 (as if it were still the viewport) before loading enough
    // pages to otherwise trigger its eviction.
    collection.installPage(0, pageEntries(0))
    collection.setPinnedPages([0])

    for (let pageIndex = 1; pageIndex < totalPages; pageIndex += 1) {
      collection.installPage(pageIndex, pageEntries(pageIndex))
    }

    expect(collection.isPageLoaded(0)).toBe(true)
    // Retention still holds for everything else: pinned page 0 plus the 11
    // most-recently-loaded unpinned pages.
    expect(collection.loadedPageCount).toBe(MAX_RETAINED_PAGES)
  })

  it('a scroll-far-then-back sequence evicts and then correctly re-signals a page as unloaded for refetch', () => {
    const collection = new PaneEntryCollection()
    const totalPages = MAX_RETAINED_PAGES + SCROLL_EXTRA_PAGES
    collection.setTotalRows(totalPages * SESSION_PAGE_SIZE)

    collection.installPage(SECOND_PAGE_INDEX, pageEntries(SECOND_PAGE_INDEX))
    expect(collection.isPageLoaded(SECOND_PAGE_INDEX)).toBe(true)

    // Scroll far away: load enough new pages to evict page 2 (never pinning it again).
    const farScrollEnd = FAR_SCROLL_START_PAGE + MAX_RETAINED_PAGES
    for (let pageIndex = FAR_SCROLL_START_PAGE; pageIndex < farScrollEnd; pageIndex += 1) {
      collection.installPage(pageIndex, pageEntries(pageIndex))
    }
    expect(collection.isPageLoaded(SECOND_PAGE_INDEX)).toBe(false)

    // Scroll back to page 2: the collection correctly reports it unloaded so
    // the caller (listing-session.ts) knows to refetch it by index.
    const secondPageFirstRow = SECOND_PAGE_INDEX * SESSION_PAGE_SIZE
    expect(collection.entryAt(secondPageFirstRow)).toBeUndefined()

    // Refetching re-populates it with identical, correctly addressed content.
    collection.installPage(SECOND_PAGE_INDEX, pageEntries(SECOND_PAGE_INDEX))
    expect(collection.isPageLoaded(SECOND_PAGE_INDEX)).toBe(true)
    expect(collection.entryAt(secondPageFirstRow)?.id).toBe('entry-1000')
  })

  it('setTotalRows(0) clears every page, matching "empty directories render with zero rows, zero pages"', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SESSION_PAGE_SIZE)
    collection.installPage(0, pageEntries(0))
    expect(collection.loadedPageCount).toBe(1)

    collection.setTotalRows(0)

    expect(collection.totalRows).toBe(0)
    expect(collection.loadedPageCount).toBe(0)
    expect(collection.loadedRowCount).toBe(0)
    expect(collection.findRowIndexByPath(windowsChildPath(TEST_ROOT, 'file-0.txt'))).toBeUndefined()
  })

  it('shrinking totalRows drops pages entirely beyond the new last valid page', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SESSION_PAGE_SIZE * THREE_PAGES)
    collection.installPage(0, pageEntries(0))
    collection.installPage(SECOND_PAGE_INDEX, pageEntries(SECOND_PAGE_INDEX))

    collection.setTotalRows(SESSION_PAGE_SIZE) // Only page 0 remains valid.

    expect(collection.isPageLoaded(0)).toBe(true)
    expect(collection.isPageLoaded(SECOND_PAGE_INDEX)).toBe(false)
  })

  it('invalidateAll drops every page and index without touching totalRows (view-revision invalidation)', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SESSION_PAGE_SIZE * TWO_PAGES)
    collection.installPage(0, pageEntries(0))
    collection.installPage(1, pageEntries(1))

    collection.invalidateAll()

    expect(collection.loadedPageCount).toBe(0)
    expect(collection.findRowIndexByPath(windowsChildPath(TEST_ROOT, 'file-0.txt'))).toBeUndefined()
    expect(collection.findRowIndexById('entry-0')).toBeUndefined()
    // Geometry (totalRows) is a caller decision on invalidation, not implied
    // by invalidateAll itself — the row count is unchanged until the caller
    // calls setTotalRows again with the new view's total.
    expect(collection.totalRows).toBe(SESSION_PAGE_SIZE * TWO_PAGES)
  })

  it('re-installing a page updates path/id indexes so a moved/renamed entry is found at its new identity only', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SESSION_PAGE_SIZE)
    collection.installPage(0, pageEntries(0, THREE_ENTRY_SAMPLE))

    const renamedPath = windowsChildPath(TEST_ROOT, 'renamed.txt')
    const renamed: DirectoryEntry = {
      ...entry(1),
      name: 'renamed.txt',
      path: renamedPath,
    }
    collection.installPage(0, [entry(0), renamed, entry(SECOND_PAGE_INDEX)])

    expect(collection.findRowIndexByPath(windowsChildPath(TEST_ROOT, 'file-1.txt'))).toBeUndefined()
    expect(collection.findRowIndexByPath(renamedPath)).toBe(1)
    // Same id, so the id index still finds it at its (possibly new) row.
    expect(collection.findRowIndexById('entry-1')).toBe(1)
  })

  it('markAccessed on an already-loaded page bumps its recency without changing content', () => {
    const collection = new PaneEntryCollection()
    const totalPages = MAX_RETAINED_PAGES + TWO_EXTRA_PAGES
    collection.setTotalRows(totalPages * SESSION_PAGE_SIZE)

    collection.installPage(0, pageEntries(0))
    for (let pageIndex = 1; pageIndex < MAX_RETAINED_PAGES; pageIndex += 1) {
      collection.installPage(pageIndex, pageEntries(pageIndex))
    }
    // Touch page 0 so it is no longer the least-recently-used page.
    collection.markAccessed(0)

    // Loading two more pages should now evict pages 1 and 2 (the new LRU
    // pages) instead of page 0.
    collection.installPage(MAX_RETAINED_PAGES, pageEntries(MAX_RETAINED_PAGES))
    collection.installPage(MAX_RETAINED_PAGES + 1, pageEntries(MAX_RETAINED_PAGES + 1))

    expect(collection.isPageLoaded(0)).toBe(true)
    expect(collection.isPageLoaded(1)).toBe(false)
  })

  it('loadedEntries returns loaded rows in ascending page order without including sparse gaps', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SESSION_PAGE_SIZE * THREE_PAGES)
    collection.installPage(SECOND_PAGE_INDEX, pageEntries(SECOND_PAGE_INDEX, SMALL_PAGE_SAMPLE))
    collection.installPage(0, pageEntries(0, SMALL_PAGE_SAMPLE))

    const loaded = collection.loadedEntries()
    expect(loaded.map((item) => item.id)).toEqual([
      'entry-0',
      'entry-1',
      'entry-1000',
      'entry-1001',
    ])
  })

  it('loadedPageIndexes reports resident pages in ascending order', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SESSION_PAGE_SIZE * FIVE_PAGES)
    collection.installPage(THIRD_PAGE_INDEX, pageEntries(THIRD_PAGE_INDEX, 1))
    collection.installPage(1, pageEntries(1, 1))

    expect(collection.loadedPageIndexes()).toEqual([1, THIRD_PAGE_INDEX])
  })

  it('replaces a loaded count row through indexes without rebuilding resident pages', () => {
    const collection = new PaneEntryCollection()
    collection.setTotalRows(SESSION_PAGE_SIZE)
    collection.installPage(0, pageEntries(0, SMALL_PAGE_SAMPLE))
    const changed = { ...entry(1), itemCount: UPDATED_ITEM_COUNT }

    expect(collection.replaceLoadedEntryByPath(changed.path, changed)).toBe(true)
    expect(collection.entryAt(1)?.itemCount).toBe(UPDATED_ITEM_COUNT)
    expect(collection.loadedPageCount).toBe(1)
    expect(
      collection.replaceLoadedEntryByPath(windowsChildPath(TEST_ROOT, 'not-loaded'), changed),
    ).toBe(false)
  })
})
