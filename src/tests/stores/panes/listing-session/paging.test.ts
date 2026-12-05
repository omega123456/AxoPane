import { describe, expect, it } from 'vitest'
import type { SessionRangeResponse } from '@/lib/types/ipc'
import { ipc } from '@/tests/ipc-mock'
import {
  ListingSession,
  MAX_IN_FLIGHT_REQUESTS,
  prefetchPageIndexes,
} from '@/stores/panes/listing-session'
import { SESSION_PAGE_SIZE } from '@/stores/panes/entry-collection'
import { LEFT_TAB_ID, TEST_ROOT } from '@/tests/utils/fixture-constants'
import { createDeferred } from '@/tests/utils/deferred'
import { sessionView } from '@/tests/utils/session-fixtures'
import {
  EVICTION_TOTAL_ROWS,
  OUT_OF_RANGE_PAGE,
  PAGE_FIVE,
  PAGE_FOUR,
  PAGE_SIX,
  PAGE_THREE,
  PAGE_TWO,
  PREFETCH_BEFORE_MAX_PAGE,
  PREFETCH_MAX_PAGE,
  RAPID_SCROLL_PAGES,
  SELECTED_PAGE_INDEX,
  SELECTED_ROW_INDEX,
  TEN_PAGES,
  THREE_DISPATCHES,
  TWO_PAGES,
  beginListingSession,
  entry,
  flushListingSession,
  holdRangeRequests,
  noopCallbacks,
  overrideBegin,
  pageResponse,
  scrollAwayFrom,
  serveRangesFrom,
  settleMicrotasks,
  spyOnRangeRequests,
  waitForPendingCount,
  type PendingRange,
} from './listing-session-helpers'

describe('ListingSession paging', () => {
  it('permits at most two range requests in flight per pane under rapid scroll-simulated page requests', async () => {
    const totalRows = SESSION_PAGE_SIZE * TEN_PAGES
    const session = await beginListingSession({ totalRows })
    const pending = holdRangeRequests()

    for (const pageIndex of RAPID_SCROLL_PAGES) {
      session.ensurePageLoaded(pageIndex)
    }

    expect(session.inFlightCount).toBeLessThanOrEqual(MAX_IN_FLIGHT_REQUESTS)
    expect(pending.map((item) => item.pageIndex)).toEqual([PAGE_THREE, PAGE_FOUR])

    pending[0].deferred.resolve(pageResponse(PAGE_THREE, totalRows))
    await settleMicrotasks()

    expect(session.inFlightCount).toBeLessThanOrEqual(MAX_IN_FLIGHT_REQUESTS)
    expect(session.collection.isPageLoaded(PAGE_THREE)).toBe(true)
  })

  it('forward/backward scrolling refetches an evicted page by index and installs it correctly', async () => {
    const session = await beginListingSession({ totalRows: EVICTION_TOTAL_ROWS })
    serveRangesFrom(EVICTION_TOTAL_ROWS)

    session.ensurePageLoaded(SELECTED_PAGE_INDEX)
    await flushListingSession(session)
    expect(session.collection.isPageLoaded(SELECTED_PAGE_INDEX)).toBe(true)

    await scrollAwayFrom(session)
    expect(session.collection.isPageLoaded(SELECTED_PAGE_INDEX)).toBe(false)

    session.ensurePageLoaded(SELECTED_PAGE_INDEX)
    await flushListingSession(session)

    expect(session.collection.isPageLoaded(SELECTED_PAGE_INDEX)).toBe(true)
    expect(session.collection.entryAt(SELECTED_ROW_INDEX)?.id).toBe(`entry-${SELECTED_ROW_INDEX}`)
  })

  it('selection/focus survive page eviction because they are tracked by path/id, not page residence', async () => {
    const session = await beginListingSession({ totalRows: EVICTION_TOTAL_ROWS })
    serveRangesFrom(EVICTION_TOTAL_ROWS)

    session.ensurePageLoaded(SELECTED_PAGE_INDEX)
    await flushListingSession(session)
    const selectedPath = entry(SELECTED_ROW_INDEX).path
    expect(session.collection.findRowIndexByPath(selectedPath)).toBe(SELECTED_ROW_INDEX)

    await scrollAwayFrom(session)
    expect(session.collection.isPageLoaded(SELECTED_PAGE_INDEX)).toBe(false)

    expect(session.collection.findRowIndexByPath(selectedPath)).toBeUndefined()
    session.ensurePageLoaded(SELECTED_PAGE_INDEX)
    await flushListingSession(session)
    expect(session.collection.findRowIndexByPath(selectedPath)).toBe(SELECTED_ROW_INDEX)
  })

  it('prefetchPageIndexes pins the viewport plus one adjacent page on each side, clamped to valid range', () => {
    expect(prefetchPageIndexes(PAGE_FIVE, PREFETCH_MAX_PAGE)).toEqual([
      PAGE_FOUR,
      PAGE_FIVE,
      PAGE_SIX,
    ])
    expect(prefetchPageIndexes(0, PREFETCH_MAX_PAGE)).toEqual([0, 1])
    expect(prefetchPageIndexes(PREFETCH_MAX_PAGE, PREFETCH_MAX_PAGE)).toEqual([
      PREFETCH_BEFORE_MAX_PAGE,
      PREFETCH_MAX_PAGE,
    ])
  })

  it('ensurePageLoaded() is a no-op before a session is ready, for an empty view, and for an out-of-range page', async () => {
    const session = new ListingSession('left', LEFT_TAB_ID, noopCallbacks())
    const rangeSpy = spyOnRangeRequests()

    session.ensurePageLoaded(0)
    expect(rangeSpy).not.toHaveBeenCalled()

    overrideBegin({ totalRows: SESSION_PAGE_SIZE * TWO_PAGES })
    await session.begin(LEFT_TAB_ID, TEST_ROOT, sessionView())

    session.ensurePageLoaded(OUT_OF_RANGE_PAGE)
    session.ensurePageLoaded(-1)
    expect(rangeSpy).not.toHaveBeenCalled()

    session.ensurePageLoaded(0)
    expect(rangeSpy).not.toHaveBeenCalled()
  })

  it('a page requested twice while already in flight is not double-dispatched, and the queue skips a page that became loaded before its turn', async () => {
    const totalRows = SESSION_PAGE_SIZE * TEN_PAGES
    const session = await beginListingSession({ totalRows })
    const dispatchedPages: number[] = []
    const pending: PendingRange[] = []
    ipc.override('get_directory_session_range', (request) => {
      dispatchedPages.push(request.pageIndex)
      const deferred = createDeferred<SessionRangeResponse>()
      pending.push({ pageIndex: request.pageIndex, deferred: deferred })
      return deferred.promise
    })

    session.ensurePageLoaded(PAGE_TWO)
    session.ensurePageLoaded(PAGE_THREE)
    session.ensurePageLoaded(PAGE_TWO)
    expect([...dispatchedPages].sort()).toEqual([PAGE_TWO, PAGE_THREE])

    session.ensurePageLoaded(PAGE_FOUR)
    expect(session.inFlightCount).toBe(MAX_IN_FLIGHT_REQUESTS)

    pending[0].deferred.resolve(pageResponse(PAGE_TWO, totalRows))
    pending[1].deferred.resolve(pageResponse(PAGE_THREE, totalRows))
    await waitForPendingCount(pending, THREE_DISPATCHES)
    expect(pending.map((item) => item.pageIndex)).toEqual([PAGE_TWO, PAGE_THREE, PAGE_FOUR])
    pending[2].deferred.resolve(pageResponse(PAGE_FOUR, totalRows))
    await flushListingSession(session)

    expect(session.collection.isPageLoaded(PAGE_TWO)).toBe(true)
    expect(session.collection.isPageLoaded(PAGE_THREE)).toBe(true)
    expect(session.collection.isPageLoaded(PAGE_FOUR)).toBe(true)
    expect(dispatchedPages).toEqual([PAGE_TWO, PAGE_THREE, PAGE_FOUR])
  })
})
