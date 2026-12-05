import { describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { ListingSession } from '@/stores/panes/listing-session'
import { SESSION_PAGE_SIZE } from '@/stores/panes/entry-collection'
import { LEFT_TAB_ID, TEST_ROOT } from '@/tests/utils/fixture-constants'
import { sessionBaseline, sessionView } from '@/tests/utils/session-fixtures'
import {
  EMPTY_PATH,
  SHORT_PAGE_ROWS,
  THREE_PAGES,
  TWO_PAGES,
  beginListingSession,
  flushListingSession,
  noopCallbacks,
  overrideBegin,
  pageEntries,
  spyOnRangeRequests,
} from './listing-session-helpers'

describe('ListingSession lifecycle and errors', () => {
  it('begin() installs the first page and total from begin_directory_session', async () => {
    const session = await beginListingSession({ totalRows: SESSION_PAGE_SIZE * THREE_PAGES })

    expect(session.currentStatus).toBe('ready')
    expect(session.collection.totalRows).toBe(SESSION_PAGE_SIZE * THREE_PAGES)
    expect(session.collection.isPageLoaded(0)).toBe(true)
    expect(session.currentBaseline).toEqual(sessionBaseline())
  })

  it('enters a terminal error state and notifies its owner after a non-protocol range failure', async () => {
    const callbacks = noopCallbacks()
    const session = await beginListingSession(
      { totalRows: SESSION_PAGE_SIZE * TWO_PAGES },
      callbacks,
    )

    ipc.reject('get_directory_session_range', new Error('transport lost'))
    session.ensurePageLoaded(1)
    await flushListingSession(session)

    expect(session.currentStatus).toBe('error')
    expect(session.currentError).toBe('transport lost')
    expect(callbacks.onChange).toHaveBeenCalled()
  })

  it('empty directories produce zero rows, zero pages, and no ensurePageLoaded activity', async () => {
    const session = await beginListingSession({ totalRows: 0, entries: [], path: EMPTY_PATH })

    expect(session.collection.totalRows).toBe(0)
    expect(session.collection.loadedPageCount).toBe(0)

    const rangeSpy = spyOnRangeRequests()
    session.ensurePageLoaded(0)
    expect(rangeSpy).not.toHaveBeenCalled()
  })

  it('release() is idempotent and safe to call twice or with no active session', async () => {
    const session = new ListingSession('left', LEFT_TAB_ID, noopCallbacks())
    await session.release()

    overrideBegin({ totalRows: SESSION_PAGE_SIZE, entries: pageEntries(0, SHORT_PAGE_ROWS) })
    await session.begin(LEFT_TAB_ID, TEST_ROOT, sessionView())

    const releaseSpy = vi.fn().mockReturnValue({ released: true })
    ipc.override('release_directory_session', releaseSpy)

    const expectedReleaseRequest = {
      paneId: 'left',
      tabId: LEFT_TAB_ID,
      sessionId: 1,
      navigationRevision: 1,
    }
    await session.release()
    expect(releaseSpy.mock.calls).toEqual([[expectedReleaseRequest]])
    expect(session.currentStatus).toBe('idle')
    expect(session.collection.totalRows).toBe(0)

    await session.release()
    expect(releaseSpy.mock.calls).toEqual([[expectedReleaseRequest]])
  })

  it('begin() surfaces a real transport failure as an error status without throwing', async () => {
    ipc.override('begin_directory_session', () => {
      throw new Error('disk unavailable')
    })
    const session = new ListingSession('left', LEFT_TAB_ID, noopCallbacks())

    await session.begin(LEFT_TAB_ID, TEST_ROOT, sessionView())

    expect(session.currentStatus).toBe('error')
    expect(session.currentError).toBe('disk unavailable')
  })

  it('reviseView() surfaces a real transport failure as an error status', async () => {
    const session = await beginListingSession({
      totalRows: SESSION_PAGE_SIZE,
      entries: pageEntries(0, SHORT_PAGE_ROWS),
    })

    ipc.override('revise_directory_session_view', () => {
      throw new Error('backend crashed')
    })
    await session.reviseView(sessionView({ sortKey: 'size' }))

    expect(session.currentStatus).toBe('error')
    expect(session.currentError).toBe('backend crashed')
  })

  it('reviseView() with no active session is a no-op', async () => {
    const session = new ListingSession('left', LEFT_TAB_ID, noopCallbacks())
    await session.reviseView(sessionView())
    expect(session.currentStatus).toBe('idle')
    expect(session.currentBaseline).toBeNull()
  })

  it('loadedEntries() returns the underlying collection snapshot for full-listing consumers', async () => {
    const session = await beginListingSession({
      totalRows: SHORT_PAGE_ROWS,
      entries: pageEntries(0, SHORT_PAGE_ROWS),
    })

    expect(session.loadedEntries().map((item) => item.id)).toEqual([
      'entry-0',
      'entry-1',
      'entry-2',
    ])
  })

  it('release() logs but does not throw when the underlying command rejects', async () => {
    const session = await beginListingSession({
      totalRows: SHORT_PAGE_ROWS,
      entries: pageEntries(0, SHORT_PAGE_ROWS),
    })

    ipc.override('release_directory_session', () => {
      throw new Error('teardown race')
    })

    await expect(session.release()).resolves.toBeUndefined()
    expect(session.currentStatus).toBe('idle')
  })

  it('a range request rejected with a typed SessionRejection is discarded without surfacing as an error', async () => {
    const session = await beginListingSession({ totalRows: SESSION_PAGE_SIZE * THREE_PAGES })

    ipc.override('get_directory_session_range', () => {
      throw { kind: 'staleView' }
    })
    session.ensurePageLoaded(1)
    await flushListingSession(session)

    expect(session.currentStatus).toBe('ready')
    expect(session.currentError).toBeNull()
    expect(session.collection.isPageLoaded(1)).toBe(false)
  })

  it('a range request rejected with a real transport error is logged and still drains the queue', async () => {
    const session = await beginListingSession({ totalRows: SESSION_PAGE_SIZE * THREE_PAGES })

    ipc.override('get_directory_session_range', () => {
      throw new Error('connection reset')
    })
    session.ensurePageLoaded(1)
    await flushListingSession(session)

    expect(session.collection.isPageLoaded(1)).toBe(false)
    expect(session.inFlightCount).toBe(0)
  })
})
