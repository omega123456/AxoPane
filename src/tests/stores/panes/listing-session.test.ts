import { describe, expect, it, vi } from 'vitest'
import type {
  BeginNavigationResponse,
  DirectoryEntry,
  SessionBaseline,
  SessionRangeResponse,
} from '@/lib/types/ipc'
import { ipc } from '@/tests/ipc-mock'
import {
  ListingSession,
  MAX_IN_FLIGHT_REQUESTS,
  prefetchPageIndexes,
} from '@/stores/panes/listing-session'
import { SESSION_PAGE_SIZE } from '@/stores/panes/entry-collection'
import { fileEntry } from '@/tests/utils/entry-fixtures'
import { LEFT_TAB_ID, TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { createDeferred, type Deferred } from '@/tests/utils/deferred'
import {
  beginSessionResponse,
  sessionBaseline,
  sessionRangeResponse,
  sessionView,
} from '@/tests/utils/session-fixtures'

type PendingRanges = Array<Deferred<SessionRangeResponse>>

type ListingSessionSpec = {
  totalRows: number
  entries?: DirectoryEntry[]
  path?: string
}

const SECOND_TAB_ID = 'left-2'
const OLD_PATH = 'C:\\old'
const NEW_PATH = 'C:\\new'
const MAX_FLUSH_ITERATIONS = 200
const MAX_PENDING_WAIT_ITERATIONS = 10
const PAGE_CACHE_EVICTION_START = 10
const PAGE_CACHE_EVICTION_PAGE_COUNT = 20
const EVICTION_TOTAL_ROWS = SESSION_PAGE_SIZE * 40
const SELECTED_PAGE_INDEX = 2
const SELECTED_ROW_INDEX = SELECTED_PAGE_INDEX * SESSION_PAGE_SIZE
const SHORT_PAGE_ROWS = 3

function entry(index: number): DirectoryEntry {
  return fileEntry(windowsChildPath(TEST_ROOT, `file-${index}.txt`), {
    id: `entry-${index}`,
    typeLabel: 'TXT file',
  })
}

function pageEntries(pageIndex: number, count = SESSION_PAGE_SIZE): DirectoryEntry[] {
  const start = pageIndex * SESSION_PAGE_SIZE
  return Array.from({ length: count }, (_, offset) => entry(start + offset))
}

function pageResponse(pageIndex: number, totalRows: number, baseline = sessionBaseline()) {
  return sessionRangeResponse({
    pageIndex: pageIndex,
    totalRows: totalRows,
    baseline: baseline,
    entries: pageEntries(pageIndex),
  })
}

function noopCallbacks() {
  return { onChange: vi.fn() }
}

function overrideBegin(spec: ListingSessionSpec) {
  ipc.override(
    'begin_directory_session',
    beginSessionResponse({
      path: spec.path ?? TEST_ROOT,
      totalRows: spec.totalRows,
      entries: spec.entries ?? pageEntries(0),
    }),
  )
}

async function beginListingSession(spec: ListingSessionSpec, callbacks = noopCallbacks()) {
  overrideBegin(spec)
  const session = new ListingSession('left', LEFT_TAB_ID, callbacks)
  await session.begin(LEFT_TAB_ID, spec.path ?? TEST_ROOT, sessionView())
  return session
}

function serveRangesFrom(totalRows: number) {
  ipc.override('get_directory_session_range', (request) =>
    pageResponse(request.pageIndex, totalRows),
  )
}

function holdRangeRequests() {
  const pending: PendingRanges = []
  ipc.override('get_directory_session_range', () => {
    const next = createDeferred<SessionRangeResponse>()
    pending.push(next)
    return next.promise
  })
  return pending
}

function spyOnRangeRequests() {
  const rangeSpy = vi.fn(() => sessionRangeResponse({ pageIndex: 0, totalRows: 0, entries: [] }))
  ipc.override('get_directory_session_range', rangeSpy)
  return rangeSpy
}

function respondInCallOrder<Response>(responses: Array<Deferred<Response>>) {
  let callCount = 0
  return () => {
    const response = responses[callCount]
    callCount += 1
    return response.promise
  }
}

async function flushListingSession(session: ListingSession) {
  for (let iteration = 0; iteration < MAX_FLUSH_ITERATIONS; iteration += 1) {
    if (session.inFlightCount === 0) {
      return
    }
    await Promise.resolve()
  }
  throw new Error('flushListingSession: requests never drained')
}

async function waitForPendingCount(pending: PendingRanges, count: number) {
  for (let iteration = 0; iteration < MAX_PENDING_WAIT_ITERATIONS; iteration += 1) {
    if (pending.length >= count) {
      return
    }
    await Promise.resolve()
  }
}

async function settleMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
}

async function scrollAwayFrom(session: ListingSession) {
  const lastPageIndex = PAGE_CACHE_EVICTION_START + PAGE_CACHE_EVICTION_PAGE_COUNT
  for (let pageIndex = PAGE_CACHE_EVICTION_START; pageIndex < lastPageIndex; pageIndex += 1) {
    session.ensurePageLoaded(pageIndex)
    await flushListingSession(session)
  }
}

function replaceViewPatch(previousBaseline: SessionBaseline, totalRows: number) {
  return {
    mode: 'replaceView' as const,
    paneId: 'left',
    tabId: LEFT_TAB_ID,
    path: TEST_ROOT,
    previousBaseline: previousBaseline,
    nextBaseline: sessionBaseline({ watchRevision: 1, viewRevision: 1 }),
    totalRows: totalRows,
  }
}

function reviseResponse(viewRevision: number): BeginNavigationResponse {
  return beginSessionResponse({
    path: TEST_ROOT,
    totalRows: SESSION_PAGE_SIZE * 5,
    baseline: sessionBaseline({ viewRevision }),
    entries: pageEntries(0),
  })
}

describe('ListingSession', () => {
  it('begin() installs the first page and total from begin_directory_session', async () => {
    const session = await beginListingSession({ totalRows: SESSION_PAGE_SIZE * 3 })

    expect(session.currentStatus).toBe('ready')
    expect(session.collection.totalRows).toBe(SESSION_PAGE_SIZE * 3)
    expect(session.collection.isPageLoaded(0)).toBe(true)
    expect(session.currentBaseline).toEqual(sessionBaseline())
  })

  it('accepts only a revision-matching session patch and invalidates rows atomically', async () => {
    const session = await beginListingSession({ totalRows: 1, entries: [entry(0)] })
    ipc.override(
      'get_directory_session_range',
      sessionRangeResponse({
        pageIndex: 0,
        totalRows: 2,
        baseline: sessionBaseline({ watchRevision: 1, viewRevision: 1 }),
        entries: [entry(0), entry(1)],
      }),
    )

    expect(session.applyPatch(replaceViewPatch(sessionBaseline({ sessionId: 99 }), 2))).toBe(false)
    expect(session.collection.entryAt(0)).toEqual(entry(0))

    expect(session.applyPatch(replaceViewPatch(sessionBaseline(), 2))).toBe(true)
    await flushListingSession(session)
    expect(session.currentBaseline).toEqual(sessionBaseline({ watchRevision: 1, viewRevision: 1 }))
    expect(session.collection.entryAt(1)).toEqual(entry(1))
  })

  it('permits at most two range requests in flight per pane under rapid scroll-simulated page requests', async () => {
    const totalRows = SESSION_PAGE_SIZE * 10
    const session = await beginListingSession({ totalRows })
    const pending = holdRangeRequests()

    for (const pageIndex of [3, 4, 5, 6, 7]) {
      session.ensurePageLoaded(pageIndex)
    }

    expect(session.inFlightCount).toBeLessThanOrEqual(MAX_IN_FLIGHT_REQUESTS)
    expect(pending.length).toBe(MAX_IN_FLIGHT_REQUESTS)

    pending[0].resolve(pageResponse(3, totalRows))
    await settleMicrotasks()

    expect(session.inFlightCount).toBeLessThanOrEqual(MAX_IN_FLIGHT_REQUESTS)
    expect(session.collection.isPageLoaded(3)).toBe(true)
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

  it('discards an in-flight range response that resolves after a newer navigation has already superseded it', async () => {
    const totalRows = SESSION_PAGE_SIZE * 5
    const session = await beginListingSession({ totalRows })
    const staleRequest = createDeferred<SessionRangeResponse>()
    ipc.override('get_directory_session_range', () => staleRequest.promise)
    session.ensurePageLoaded(2)
    expect(session.inFlightCount).toBe(1)

    const newerBaseline = sessionBaseline({ sessionId: 2, navigationRevision: 2 })
    ipc.override(
      'begin_directory_session',
      beginSessionResponse({
        path: 'C:\\other',
        totalRows: SESSION_PAGE_SIZE,
        baseline: newerBaseline,
        entries: pageEntries(0, SHORT_PAGE_ROWS),
      }),
    )
    await session.begin(LEFT_TAB_ID, 'C:\\other', sessionView())
    expect(session.currentBaseline).toEqual(newerBaseline)

    staleRequest.resolve(pageResponse(2, totalRows))
    await settleMicrotasks()

    expect(session.collection.isPageLoaded(2)).toBe(false)
    expect(session.collection.totalRows).toBe(SESSION_PAGE_SIZE)
  })

  it('enters a terminal error state and notifies its owner after a non-protocol range failure', async () => {
    const callbacks = noopCallbacks()
    const session = await beginListingSession({ totalRows: SESSION_PAGE_SIZE * 2 }, callbacks)

    ipc.reject('get_directory_session_range', new Error('transport lost'))
    session.ensurePageLoaded(1)
    await flushListingSession(session)

    expect(session.currentStatus).toBe('error')
    expect(session.currentError).toBe('transport lost')
    expect(callbacks.onChange).toHaveBeenCalled()
  })

  it('a view revision change (reviseView) invalidates every sparse page and cannot be filled by a stale in-flight response', async () => {
    const totalRows = SESSION_PAGE_SIZE * 5
    const session = await beginListingSession({ totalRows })
    const staleRequest = createDeferred<SessionRangeResponse>()
    ipc.override('get_directory_session_range', () => staleRequest.promise)
    session.ensurePageLoaded(2)

    ipc.override('revise_directory_session_view', reviseResponse(1))
    await session.reviseView(sessionView({ sortKey: 'size' }))
    expect(session.currentBaseline).toEqual(sessionBaseline({ viewRevision: 1 }))

    staleRequest.resolve(pageResponse(2, totalRows))
    await settleMicrotasks()

    expect(session.collection.isPageLoaded(2)).toBe(false)
  })

  it('a stale reviseView response cannot downgrade an already-installed newer same-session view baseline', async () => {
    const session = await beginListingSession({ totalRows: SESSION_PAGE_SIZE * 5 })
    const firstRevise = createDeferred<BeginNavigationResponse>()
    const secondRevise = createDeferred<BeginNavigationResponse>()
    ipc.override('revise_directory_session_view', respondInCallOrder([firstRevise, secondRevise]))

    const firstPromise = session.reviseView(sessionView({ sortKey: 'size' }))
    const secondPromise = session.reviseView(sessionView({ filter: 'x' }))

    secondRevise.resolve(reviseResponse(2))
    await secondPromise
    expect(session.currentBaseline).toEqual(sessionBaseline({ viewRevision: 2 }))

    firstRevise.resolve(reviseResponse(1))
    await firstPromise

    expect(session.currentBaseline).toEqual(sessionBaseline({ viewRevision: 2 }))
  })

  it('empty directories produce zero rows, zero pages, and no ensurePageLoaded activity', async () => {
    const session = await beginListingSession({ totalRows: 0, entries: [], path: 'C:\\empty' })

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

    await session.release()
    expect(releaseSpy).toHaveBeenCalledTimes(1)
    expect(session.currentStatus).toBe('idle')
    expect(session.collection.totalRows).toBe(0)

    await session.release()
    expect(releaseSpy).toHaveBeenCalledTimes(1)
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
    expect(prefetchPageIndexes(5, 20)).toEqual([4, 5, 6])
    expect(prefetchPageIndexes(0, 20)).toEqual([0, 1])
    expect(prefetchPageIndexes(20, 20)).toEqual([19, 20])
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

  it('ensurePageLoaded() is a no-op before a session is ready, for an empty view, and for an out-of-range page', async () => {
    const session = new ListingSession('left', LEFT_TAB_ID, noopCallbacks())
    const rangeSpy = spyOnRangeRequests()

    session.ensurePageLoaded(0)
    expect(rangeSpy).not.toHaveBeenCalled()

    overrideBegin({ totalRows: SESSION_PAGE_SIZE * 2 })
    await session.begin(LEFT_TAB_ID, TEST_ROOT, sessionView())

    session.ensurePageLoaded(5)
    session.ensurePageLoaded(-1)
    expect(rangeSpy).not.toHaveBeenCalled()

    session.ensurePageLoaded(0)
    expect(rangeSpy).not.toHaveBeenCalled()
  })

  it('a page requested twice while already in flight is not double-dispatched, and the queue skips a page that became loaded before its turn', async () => {
    const totalRows = SESSION_PAGE_SIZE * 10
    const session = await beginListingSession({ totalRows })
    const dispatchSpy = vi.fn()
    const pending: PendingRanges = []
    ipc.override('get_directory_session_range', (request) => {
      dispatchSpy(request.pageIndex)
      const next = createDeferred<SessionRangeResponse>()
      pending.push(next)
      return next.promise
    })

    session.ensurePageLoaded(2)
    session.ensurePageLoaded(3)
    session.ensurePageLoaded(2)
    expect(dispatchSpy).toHaveBeenCalledTimes(2)
    expect(dispatchSpy.mock.calls.map((call) => call[0]).sort()).toEqual([2, 3])

    session.ensurePageLoaded(4)
    expect(session.inFlightCount).toBe(MAX_IN_FLIGHT_REQUESTS)

    pending[0].resolve(pageResponse(2, totalRows))
    pending[1].resolve(pageResponse(3, totalRows))
    await waitForPendingCount(pending, 3)
    expect(pending).toHaveLength(3)
    pending[2].resolve(pageResponse(4, totalRows))
    await flushListingSession(session)

    expect(session.collection.isPageLoaded(2)).toBe(true)
    expect(session.collection.isPageLoaded(3)).toBe(true)
    expect(session.collection.isPageLoaded(4)).toBe(true)
    expect(dispatchSpy).toHaveBeenCalledTimes(3)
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

  it('ignores a stale begin failure after a newer tab navigation becomes ready', async () => {
    const beginsByTab: Record<string, Deferred<BeginNavigationResponse>> = {
      [LEFT_TAB_ID]: createDeferred<BeginNavigationResponse>(),
      [SECOND_TAB_ID]: createDeferred<BeginNavigationResponse>(),
    }
    const callbacks = noopCallbacks()
    ipc.override('begin_directory_session', (request) => beginsByTab[request.tabId].promise)
    const session = new ListingSession('left', LEFT_TAB_ID, callbacks)

    const first = session.begin(LEFT_TAB_ID, OLD_PATH, sessionView())
    const second = session.begin(SECOND_TAB_ID, NEW_PATH, sessionView())
    beginsByTab[SECOND_TAB_ID].resolve(
      beginSessionResponse({
        tabId: SECOND_TAB_ID,
        path: NEW_PATH,
        baseline: sessionBaseline({ sessionId: 2 }),
        entries: [entry(0)],
      }),
    )
    await second
    const changesAfterCurrentBegin = callbacks.onChange.mock.calls.length

    beginsByTab[LEFT_TAB_ID].reject(new Error('old tab unavailable'))
    await first

    expect(session.currentStatus).toBe('ready')
    expect(session.currentBaseline).toEqual(sessionBaseline({ sessionId: 2 }))
    expect(callbacks.onChange).toHaveBeenCalledTimes(changesAfterCurrentBegin)
  })

  it('does not let stale range completion clear current page bookkeeping after a tab switch', async () => {
    const totalRows = SESSION_PAGE_SIZE * 3
    const sessionsByTab: Record<string, { path: string; sessionId: number }> = {
      [LEFT_TAB_ID]: { path: OLD_PATH, sessionId: 1 },
      [SECOND_TAB_ID]: { path: NEW_PATH, sessionId: 2 },
    }
    ipc.override('begin_directory_session', (request) =>
      beginSessionResponse({
        tabId: request.tabId,
        path: sessionsByTab[request.tabId].path,
        totalRows: totalRows,
        baseline: sessionBaseline({ sessionId: sessionsByTab[request.tabId].sessionId }),
        entries: pageEntries(0),
      }),
    )
    const oldRange = createDeferred<SessionRangeResponse>()
    const newRange = createDeferred<SessionRangeResponse>()
    ipc.override('get_directory_session_range', respondInCallOrder([oldRange, newRange]))
    const session = new ListingSession('left', LEFT_TAB_ID, noopCallbacks())
    await session.begin(LEFT_TAB_ID, OLD_PATH, sessionView())
    session.ensurePageLoaded(1)
    expect(session.inFlightCount).toBe(1)

    await session.begin(SECOND_TAB_ID, NEW_PATH, sessionView())
    session.ensurePageLoaded(1)
    expect(session.inFlightCount).toBe(1)

    oldRange.resolve(pageResponse(1, totalRows))
    await Promise.resolve()
    expect(session.inFlightCount).toBe(1)

    newRange.resolve(pageResponse(1, totalRows, sessionBaseline({ sessionId: 2 })))
    await flushListingSession(session)
    expect(session.inFlightCount).toBe(0)
    expect(session.collection.isPageLoaded(1)).toBe(true)
  })

  it('a range request rejected with a typed SessionRejection is discarded without surfacing as an error', async () => {
    const session = await beginListingSession({ totalRows: SESSION_PAGE_SIZE * 3 })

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
    const session = await beginListingSession({ totalRows: SESSION_PAGE_SIZE * 3 })

    ipc.override('get_directory_session_range', () => {
      throw new Error('connection reset')
    })
    session.ensurePageLoaded(1)
    await flushListingSession(session)

    expect(session.collection.isPageLoaded(1)).toBe(false)
    expect(session.inFlightCount).toBe(0)
  })
})
