import { vi } from 'vitest'
import type {
  BeginNavigationResponse,
  DirectoryEntry,
  SessionBaseline,
  SessionRangeResponse,
} from '@/lib/types/ipc'
import { ipc } from '@/tests/ipc-mock'
import { ListingSession } from '@/stores/panes/listing-session'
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

export type PendingRange = {
  pageIndex: number
  deferred: Deferred<SessionRangeResponse>
}

type ListingSessionSpec = {
  totalRows: number
  entries?: DirectoryEntry[]
  path?: string
}

export const SECOND_TAB_ID = 'left-2'
export const OLD_PATH = 'C:\\old'
export const NEW_PATH = 'C:\\new'
export const OTHER_PATH = 'C:\\other'
export const EMPTY_PATH = 'C:\\empty'
const MAX_FLUSH_ITERATIONS = 200
const MAX_PENDING_WAIT_ITERATIONS = 10
const PAGE_CACHE_EVICTION_START = 10
const PAGE_CACHE_EVICTION_PAGE_COUNT = 20
const EVICTION_PAGE_MULTIPLIER = 40
export const EVICTION_TOTAL_ROWS = SESSION_PAGE_SIZE * EVICTION_PAGE_MULTIPLIER
export const TWO_PAGES = 2
export const THREE_PAGES = 3
export const FIVE_PAGES = 5
export const TEN_PAGES = 10
export const PAGE_TWO = 2
export const PAGE_THREE = 3
export const PAGE_FOUR = 4
export const PAGE_FIVE = 5
export const PAGE_SIX = 6
const PAGE_SEVEN = 7
export const OUT_OF_RANGE_PAGE = 5
export const SELECTED_PAGE_INDEX = 2
export const SELECTED_ROW_INDEX = SELECTED_PAGE_INDEX * SESSION_PAGE_SIZE
export const SHORT_PAGE_ROWS = 3
export const TWO_ROWS = 2
export const THREE_DISPATCHES = 3
export const STALE_SESSION_ID = 99
export const SECOND_SESSION_ID = 2
export const SECOND_NAVIGATION_REVISION = 2
export const SECOND_VIEW_REVISION = 2
export const PREFETCH_MAX_PAGE = 20
export const PREFETCH_BEFORE_MAX_PAGE = 19
export const RAPID_SCROLL_PAGES = [PAGE_THREE, PAGE_FOUR, PAGE_FIVE, PAGE_SIX, PAGE_SEVEN]

export function entry(index: number): DirectoryEntry {
  return fileEntry(windowsChildPath(TEST_ROOT, `file-${index}.txt`), {
    id: `entry-${index}`,
    typeLabel: 'TXT file',
  })
}

export function pageEntries(pageIndex: number, count = SESSION_PAGE_SIZE): DirectoryEntry[] {
  const start = pageIndex * SESSION_PAGE_SIZE
  return Array.from({ length: count }, (_, offset) => entry(start + offset))
}

export function pageResponse(pageIndex: number, totalRows: number, baseline = sessionBaseline()) {
  return sessionRangeResponse({
    pageIndex: pageIndex,
    totalRows: totalRows,
    baseline: baseline,
    entries: pageEntries(pageIndex),
  })
}

export function noopCallbacks() {
  return { onChange: vi.fn() }
}

export function overrideBegin(spec: ListingSessionSpec) {
  ipc.override(
    'begin_directory_session',
    beginSessionResponse({
      path: spec.path ?? TEST_ROOT,
      totalRows: spec.totalRows,
      entries: spec.entries ?? pageEntries(0),
    }),
  )
}

export async function beginListingSession(spec: ListingSessionSpec, callbacks = noopCallbacks()) {
  overrideBegin(spec)
  const session = new ListingSession('left', LEFT_TAB_ID, callbacks)
  await session.begin(LEFT_TAB_ID, spec.path ?? TEST_ROOT, sessionView())
  return session
}

export function serveRangesFrom(totalRows: number) {
  ipc.override('get_directory_session_range', (request) =>
    pageResponse(request.pageIndex, totalRows),
  )
}

export function holdRangeRequests() {
  const pending: PendingRange[] = []
  ipc.override('get_directory_session_range', (request) => {
    const deferred = createDeferred<SessionRangeResponse>()
    pending.push({ pageIndex: request.pageIndex, deferred: deferred })
    return deferred.promise
  })
  return pending
}

export function spyOnRangeRequests() {
  const rangeSpy = vi.fn(() => sessionRangeResponse({ pageIndex: 0, totalRows: 0, entries: [] }))
  ipc.override('get_directory_session_range', rangeSpy)
  return rangeSpy
}

export function respondInCallOrder<Response>(responses: Array<Deferred<Response>>) {
  let callCount = 0
  return () => {
    const response = responses[callCount]
    callCount += 1
    return response.promise
  }
}

export async function flushListingSession(session: ListingSession) {
  for (let iteration = 0; iteration < MAX_FLUSH_ITERATIONS; iteration += 1) {
    if (session.inFlightCount === 0) {
      return
    }
    await Promise.resolve()
  }
  throw new Error('flushListingSession: requests never drained')
}

export async function waitForPendingCount(pending: PendingRange[], count: number) {
  for (let iteration = 0; iteration < MAX_PENDING_WAIT_ITERATIONS; iteration += 1) {
    if (pending.length >= count) {
      return
    }
    await Promise.resolve()
  }
}

export async function settleMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
}

export async function scrollAwayFrom(session: ListingSession) {
  const lastPageIndex = PAGE_CACHE_EVICTION_START + PAGE_CACHE_EVICTION_PAGE_COUNT
  for (let pageIndex = PAGE_CACHE_EVICTION_START; pageIndex < lastPageIndex; pageIndex += 1) {
    session.ensurePageLoaded(pageIndex)
    await flushListingSession(session)
  }
}

export function replaceViewPatch(previousBaseline: SessionBaseline, totalRows: number) {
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

export function reviseResponse(viewRevision: number): BeginNavigationResponse {
  return beginSessionResponse({
    path: TEST_ROOT,
    totalRows: SESSION_PAGE_SIZE * FIVE_PAGES,
    baseline: sessionBaseline({ viewRevision }),
    entries: pageEntries(0),
  })
}
