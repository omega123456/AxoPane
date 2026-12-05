import {
  SESSION_PAGE_SIZE,
  type BeginNavigationResponse,
  type DirectoryEntry,
  type SessionBaseline,
  type SessionRangeResponse,
  type SessionViewParams,
} from '@/lib/types/ipc'
import { LEFT_TAB_ID } from './fixture-constants'

export type SessionListingSpec = {
  path: string
  entries: DirectoryEntry[]
  totalRows?: number
  baseline?: SessionBaseline
  paneId?: string
  tabId?: string
}

export type SessionRangeSpec = {
  pageIndex: number
  entries: DirectoryEntry[]
  totalRows: number
  baseline?: SessionBaseline
}

export function sessionBaseline(overrides: Partial<SessionBaseline> = {}): SessionBaseline {
  return { sessionId: 1, navigationRevision: 1, watchRevision: 0, viewRevision: 0, ...overrides }
}

export function sessionView(overrides: Partial<SessionViewParams> = {}): SessionViewParams {
  return {
    sortKey: 'name',
    sortDirection: 'asc',
    filter: '',
    showHidden: false,
    includeItemCounts: false,
    ...overrides,
  }
}

export function beginSessionResponse(spec: SessionListingSpec): BeginNavigationResponse {
  return {
    paneId: spec.paneId ?? 'left',
    tabId: spec.tabId ?? LEFT_TAB_ID,
    path: spec.path,
    baseline: spec.baseline ?? sessionBaseline(),
    totalRows: spec.totalRows ?? spec.entries.length,
    pageSize: SESSION_PAGE_SIZE,
    firstPage: { pageIndex: 0, entries: spec.entries.slice(0, SESSION_PAGE_SIZE) },
  }
}

export function sessionRangeResponse(spec: SessionRangeSpec): SessionRangeResponse {
  return {
    baseline: spec.baseline ?? sessionBaseline(),
    totalRows: spec.totalRows,
    page: { pageIndex: spec.pageIndex, entries: spec.entries },
  }
}
