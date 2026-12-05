import { describe, expect, it } from 'vitest'
import type { BeginNavigationResponse, SessionRangeResponse } from '@/lib/types/ipc'
import { ipc } from '@/tests/ipc-mock'
import { ListingSession } from '@/stores/panes/listing-session'
import { SESSION_PAGE_SIZE } from '@/stores/panes/entry-collection'
import { LEFT_TAB_ID } from '@/tests/utils/fixture-constants'
import { createDeferred, type Deferred } from '@/tests/utils/deferred'
import {
  beginSessionResponse,
  sessionBaseline,
  sessionRangeResponse,
  sessionView,
} from '@/tests/utils/session-fixtures'
import {
  FIVE_PAGES,
  NEW_PATH,
  OLD_PATH,
  OTHER_PATH,
  PAGE_TWO,
  SECOND_NAVIGATION_REVISION,
  SECOND_SESSION_ID,
  SECOND_TAB_ID,
  SECOND_VIEW_REVISION,
  SHORT_PAGE_ROWS,
  STALE_SESSION_ID,
  THREE_PAGES,
  TWO_ROWS,
  beginListingSession,
  entry,
  flushListingSession,
  noopCallbacks,
  pageEntries,
  pageResponse,
  replaceViewPatch,
  respondInCallOrder,
  reviseResponse,
  settleMicrotasks,
} from './listing-session-helpers'

describe('ListingSession revisions and stale responses', () => {
  it('accepts only a revision-matching session patch and invalidates rows atomically', async () => {
    const session = await beginListingSession({ totalRows: 1, entries: [entry(0)] })
    ipc.override(
      'get_directory_session_range',
      sessionRangeResponse({
        pageIndex: 0,
        totalRows: TWO_ROWS,
        baseline: sessionBaseline({ watchRevision: 1, viewRevision: 1 }),
        entries: [entry(0), entry(1)],
      }),
    )

    expect(
      session.applyPatch(
        replaceViewPatch(sessionBaseline({ sessionId: STALE_SESSION_ID }), TWO_ROWS),
      ),
    ).toBe(false)
    expect(session.collection.entryAt(0)).toEqual(entry(0))

    expect(session.applyPatch(replaceViewPatch(sessionBaseline(), TWO_ROWS))).toBe(true)
    await flushListingSession(session)
    expect(session.currentBaseline).toEqual(sessionBaseline({ watchRevision: 1, viewRevision: 1 }))
    expect(session.collection.entryAt(1)).toEqual(entry(1))
  })

  it('discards an in-flight range response that resolves after a newer navigation has already superseded it', async () => {
    const totalRows = SESSION_PAGE_SIZE * FIVE_PAGES
    const session = await beginListingSession({ totalRows })
    const staleRequest = createDeferred<SessionRangeResponse>()
    ipc.override('get_directory_session_range', () => staleRequest.promise)
    session.ensurePageLoaded(PAGE_TWO)
    expect(session.inFlightCount).toBe(1)

    const newerBaseline = sessionBaseline({
      sessionId: SECOND_SESSION_ID,
      navigationRevision: SECOND_NAVIGATION_REVISION,
    })
    ipc.override(
      'begin_directory_session',
      beginSessionResponse({
        path: OTHER_PATH,
        totalRows: SESSION_PAGE_SIZE,
        baseline: newerBaseline,
        entries: pageEntries(0, SHORT_PAGE_ROWS),
      }),
    )
    await session.begin(LEFT_TAB_ID, OTHER_PATH, sessionView())
    expect(session.currentBaseline).toEqual(newerBaseline)

    staleRequest.resolve(pageResponse(PAGE_TWO, totalRows))
    await settleMicrotasks()

    expect(session.collection.isPageLoaded(PAGE_TWO)).toBe(false)
    expect(session.collection.totalRows).toBe(SESSION_PAGE_SIZE)
  })

  it('a view revision change (reviseView) invalidates every sparse page and cannot be filled by a stale in-flight response', async () => {
    const totalRows = SESSION_PAGE_SIZE * FIVE_PAGES
    const session = await beginListingSession({ totalRows })
    const staleRequest = createDeferred<SessionRangeResponse>()
    ipc.override('get_directory_session_range', () => staleRequest.promise)
    session.ensurePageLoaded(PAGE_TWO)

    ipc.override('revise_directory_session_view', reviseResponse(1))
    await session.reviseView(sessionView({ sortKey: 'size' }))
    expect(session.currentBaseline).toEqual(sessionBaseline({ viewRevision: 1 }))

    staleRequest.resolve(pageResponse(PAGE_TWO, totalRows))
    await settleMicrotasks()

    expect(session.collection.isPageLoaded(PAGE_TWO)).toBe(false)
  })

  it('a stale reviseView response cannot downgrade an already-installed newer same-session view baseline', async () => {
    const session = await beginListingSession({ totalRows: SESSION_PAGE_SIZE * FIVE_PAGES })
    const firstRevise = createDeferred<BeginNavigationResponse>()
    const secondRevise = createDeferred<BeginNavigationResponse>()
    ipc.override('revise_directory_session_view', respondInCallOrder([firstRevise, secondRevise]))

    const firstPromise = session.reviseView(sessionView({ sortKey: 'size' }))
    const secondPromise = session.reviseView(sessionView({ filter: 'x' }))

    secondRevise.resolve(reviseResponse(SECOND_VIEW_REVISION))
    await secondPromise
    expect(session.currentBaseline).toEqual(sessionBaseline({ viewRevision: SECOND_VIEW_REVISION }))

    firstRevise.resolve(reviseResponse(1))
    await firstPromise

    expect(session.currentBaseline).toEqual(sessionBaseline({ viewRevision: SECOND_VIEW_REVISION }))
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
        baseline: sessionBaseline({ sessionId: SECOND_SESSION_ID }),
        entries: [entry(0)],
      }),
    )
    await second
    callbacks.onChange.mockClear()

    beginsByTab[LEFT_TAB_ID].reject(new Error('old tab unavailable'))
    await first

    expect(session.currentStatus).toBe('ready')
    expect(session.currentBaseline).toEqual(sessionBaseline({ sessionId: SECOND_SESSION_ID }))
    expect(callbacks.onChange).not.toHaveBeenCalled()
  })

  it('does not let stale range completion clear current page bookkeeping after a tab switch', async () => {
    const totalRows = SESSION_PAGE_SIZE * THREE_PAGES
    const sessionsByTab: Record<string, { path: string; sessionId: number }> = {
      [LEFT_TAB_ID]: { path: OLD_PATH, sessionId: 1 },
      [SECOND_TAB_ID]: { path: NEW_PATH, sessionId: SECOND_SESSION_ID },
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

    newRange.resolve(pageResponse(1, totalRows, sessionBaseline({ sessionId: SECOND_SESSION_ID })))
    await flushListingSession(session)
    expect(session.inFlightCount).toBe(0)
    expect(session.collection.isPageLoaded(1)).toBe(true)
  })
})
