import { act } from '@testing-library/react'
import { onTestFinished } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { fixtures } from '@/tests/fixtures'
import {
  SESSION_PAGE_SIZE,
  type BeginNavigationRequest,
  type DirectoryEntry,
  type ListDirRequest,
  type ListDirResponse,
  type ThumbnailCandidateRequest,
  type ThumbnailResultEvent,
} from '@/lib/types/ipc'
import { captureAnimationFrames } from '@/tests/utils/timers'
import { OMEGA_HOME, PROJECTS_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { beginSessionResponse, type SessionListingSpec } from '@/tests/utils/session-fixtures'
import { useThumbnailStore } from '@/stores/thumbnail-store'

export const [documents, media, report] = fixtures.list_dir.entries
export const DOCUMENTS_PATH = documents.path
export const THUMBNAIL_TAB_ID = 'thumb-tab'
export const THUMBNAIL_DATA_URL = 'data:image/png;base64,AA=='
export const REPORT_ICON_DATA_URL = 'data:image/png;base64,report-icon'
export const SELECTED_ROW_CLASSES = 'bg-light-tint dark:bg-dark-tint'
export const STITCHED_SESSION_ID = 42

const PINNED_ENTRIES_COUNT = 2
const FIRST_PAGE_FILLER_COUNT = SESSION_PAGE_SIZE - PINNED_ENTRIES_COUNT
const ROOT_PATHS = new Set([OMEGA_HOME, PROJECTS_ROOT, 'C:\\', 'D:\\'])

const ROOT_LISTINGS_BY_SORT_AND_FILTER: Partial<
  Record<ListDirRequest['sortKey'], Record<string, DirectoryEntry[]>>
> = {
  name: { '': [documents, media, report], Media: [media] },
  modified: { '': [media, documents, report] },
}

export const reportThumbnailCandidate: ThumbnailCandidateRequest = {
  path: report.path,
  modifiedUnixSeconds: 10,
  sizeBytes: 20,
  isDirectory: false,
  priority: 'visible',
  order: 0,
}

function rootListingFor(request: ListDirRequest): DirectoryEntry[] {
  return ROOT_LISTINGS_BY_SORT_AND_FILTER[request.sortKey]?.[request.filter] ?? []
}

export function createDirResponse(request: ListDirRequest): ListDirResponse {
  const isRootPath = ROOT_PATHS.has(request.path)
  const entries = isRootPath ? rootListingFor(request) : []
  return { path: request.path, entries: entries }
}

export function installListDirOverride() {
  ipc.override('list_dir', createDirResponse)
  ipc.override('list_tree_children', (request) => ({ path: request.path, children: [] }))
}

export function sessionFromListing(request: BeginNavigationRequest) {
  const listing = createDirResponse({ path: request.path, ...request.view })
  return beginSessionResponse({
    paneId: request.paneId,
    tabId: request.tabId,
    path: request.path,
    entries: listing.entries,
  })
}

export function thumbnailReadyEvent(candidate: ThumbnailCandidateRequest): ThumbnailResultEvent[] {
  return [
    {
      paneId: 'left',
      tabId: THUMBNAIL_TAB_ID,
      path: OMEGA_HOME,
      generation: 1,
      fingerprintPath: candidate.path,
      modifiedUnixSeconds: candidate.modifiedUnixSeconds,
      sizeBytes: candidate.sizeBytes,
      state: 'ready',
      quality: 'high',
      dataUrl: THUMBNAIL_DATA_URL,
    },
  ]
}

export function trackAnimationFrames() {
  const frames = captureAnimationFrames()
  onTestFinished(frames.restore)
  return frames
}

function directoryNamed(name: string, id: string): DirectoryEntry {
  return { ...media, id: id, name: name, path: windowsChildPath(OMEGA_HOME, name) }
}

function fillerEntries(count: number) {
  return Array.from({ length: count }, (_, index) =>
    directoryNamed(`Filler-${index}`, `filler-${index}`),
  )
}

export function stitchedListingFor(path: string): Omit<SessionListingSpec, 'path'> {
  const firstPageRows = [documents, media, ...fillerEntries(FIRST_PAGE_FILLER_COUNT)]
  const stitchedTotalRows = firstPageRows.length + 1
  const listingsByPath: Record<string, Omit<SessionListingSpec, 'path'>> = {
    [OMEGA_HOME]: { entries: firstPageRows, totalRows: stitchedTotalRows },
  }
  return listingsByPath[path] ?? { entries: [], totalRows: 0 }
}

export function dispatchMouseUp(button: number) {
  act(() => {
    window.dispatchEvent(new MouseEvent('mouseup', { button }))
  })
}

export async function setVisibleThumbnailCandidate(candidate: ThumbnailCandidateRequest) {
  await act(async () => {
    await useThumbnailStore
      .getState()
      .setVisibleCandidates(
        { paneId: 'left', tabId: THUMBNAIL_TAB_ID, path: OMEGA_HOME, mode: 'thumbnails' },
        [candidate],
      )
  })
}
