import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc, spyOnCommand } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import {
  SESSION_PAGE_SIZE,
  type ActiveItemsSortResponse,
  type BeginNavigationRequest,
  type BeginNavigationResponse,
  type SessionRangeResponse,
} from '@/lib/types/ipc'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { EVERYTHING_INDEX_READY } from '@/tests/utils/index-status-fixtures'
import { setPaneState } from '@/tests/utils/stores'
import { createDeferred } from '@/tests/utils/deferred'
import { beginSessionResponse, sessionBaseline } from '@/tests/utils/session-fixtures'
import {
  leftTabId,
  resetPanesStoreTest,
  rootFile,
  rootFolder,
  sessionResponder,
} from './panes-store-helpers'

const FIRST_PAGE_PREVIEW_COUNT = 3
const SECOND_PAGE_TAIL_COUNT = 2

describe('panes-store v2 directory sessions', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('shows entries once the session begins', async () => {
    ipc.override(
      'begin_directory_session',
      sessionResponder({
        entries: [rootFolder('Alpha'), rootFolder('Bravo'), rootFolder('Charlie')],
        sessionId: 7,
      }),
    )

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(usePanesStore.getState().panes.left.loading).toBe(false)
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Bravo',
      'Charlie',
    ])
  })

  it('stitches multiple v2 range pages into the pane in page order', async () => {
    const pageOneEntries = Array.from({ length: SESSION_PAGE_SIZE }, (_, index) =>
      rootFolder(`Page0-${index}`),
    )
    const pageTwoEntries = [rootFolder('Page1-Alpha'), rootFolder('Page1-Bravo')]
    const totalRows = pageOneEntries.length + pageTwoEntries.length
    ipc.override('begin_directory_session', (request) =>
      beginSessionResponse({
        paneId: request.paneId,
        tabId: request.tabId,
        path: request.path,
        totalRows: totalRows,
        baseline: sessionBaseline({ sessionId: 41, navigationRevision: 41 }),
        entries: pageOneEntries,
      }),
    )
    ipc.override('get_directory_session_range', (request) => ({
      baseline: request.baseline,
      totalRows: totalRows,
      page: { pageIndex: request.pageIndex, entries: pageTwoEntries },
    }))

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    const entries = usePanesStore.getState().panes.left.entries
    expect(entries.map((entry) => entry.name)).toEqual([
      ...pageOneEntries.map((entry) => entry.name),
      ...pageTwoEntries.map((entry) => entry.name),
    ])
    expect(entries.slice(0, FIRST_PAGE_PREVIEW_COUNT).map((entry) => entry.name)).toEqual([
      'Page0-0',
      'Page0-1',
      'Page0-2',
    ])
    expect(entries.slice(-SECOND_PAGE_TAIL_COUNT).map((entry) => entry.name)).toEqual([
      'Page1-Alpha',
      'Page1-Bravo',
    ])
  })

  it('keeps the current rows visible while a watcher replacement view loads', async () => {
    const initial = [rootFolder('Alpha')]
    const next = [rootFolder('Alpha'), rootFolder('Bravo')]
    const previousBaseline = sessionBaseline({ sessionId: 51, navigationRevision: 51 })
    const nextBaseline = { ...previousBaseline, watchRevision: 1, viewRevision: 1 }
    const replacementRange = createDeferred<SessionRangeResponse>()
    ipc.override('begin_directory_session', (request) =>
      beginSessionResponse({
        paneId: request.paneId,
        tabId: request.tabId,
        path: request.path,
        baseline: previousBaseline,
        entries: initial,
      }),
    )
    ipc.override('get_directory_session_range', () => replacementRange.promise)

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    usePanesStore.getState().applySessionPatch({
      mode: 'replaceView',
      paneId: 'left',
      tabId: leftTabId(),
      path: TEST_ROOT,
      previousBaseline: previousBaseline,
      nextBaseline: nextBaseline,
      totalRows: next.length,
    })

    expect(usePanesStore.getState().panes.left.loading).toBe(false)
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
    ])

    replacementRange.resolve({
      baseline: nextBaseline,
      totalRows: next.length,
      page: { pageIndex: 0, entries: next },
    })
    await vi.waitFor(() =>
      expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
        'Alpha',
        'Bravo',
      ]),
    )
    expect(usePanesStore.getState().panes.left.loading).toBe(false)
  })

  it('ignores sort actions while a session begin is still pending', async () => {
    const pendingBegin = createDeferred<BeginNavigationResponse>()
    ipc.override('begin_directory_session', () => pendingBegin.promise)
    void usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await vi.waitFor(() => expect(usePanesStore.getState().panes.left.loading).toBe(true))

    await usePanesStore.getState().setSort('left', 'items')
    const pane = usePanesStore.getState().panes.left
    expect(pane.sortKey).toBe('name')
    expect(pane.itemsSortStatus).toBe('idle')
    expect(pane.loading).toBe(true)
  })

  it('runs the backend Items sort only after the session finishes loading', async () => {
    const pendingSort = createDeferred<ActiveItemsSortResponse>()
    const sortActiveItems = vi.fn(() => pendingSort.promise)
    ipc.override('sort_active_items', sortActiveItems)
    ipc.override(
      'begin_directory_session',
      sessionResponder({ entries: [rootFolder('Alpha'), rootFolder('Zulu')], sessionId: 9 }),
    )
    setPaneState('left', { sortKey: 'items', sortDirection: 'desc' })

    void usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await vi.waitFor(() =>
      expect(sortActiveItems.mock.calls).toEqual([
        [
          expect.objectContaining({
            context: expect.objectContaining({ path: TEST_ROOT }),
            sortDirection: 'desc',
          }),
        ],
      ]),
    )

    const requestId = await vi.waitFor(() => {
      const currentRequestId = usePanesStore.getState().panes.left.listRequestId
      expect(currentRequestId).toBeGreaterThan(0)
      return currentRequestId
    })
    pendingSort.resolve({
      kind: 'ready',
      context: { paneId: 'left', tabId: leftTabId(), requestId: requestId, path: TEST_ROOT },
      path: TEST_ROOT,
      entries: [rootFolder('Zulu'), rootFolder('Alpha')],
    })
    await vi.waitFor(() =>
      expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
        'Zulu',
        'Alpha',
      ]),
    )
  })

  it('arms the watcher and eager-sizes directories once the session finishes loading', async () => {
    const setTabWatch = spyOnCommand('set_tab_watch')
    const requestFolderSizes = spyOnCommand('request_folder_sizes')
    ipc.override(
      'begin_directory_session',
      sessionResponder({ entries: [rootFolder('Alpha'), rootFolder('Bravo')], sessionId: 3 }),
    )
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    const tabId = leftTabId()
    const requestId = usePanesStore.getState().panes.left.listRequestId

    await vi.waitFor(() => {
      expect(setTabWatch).toHaveBeenCalledWith(
        expect.objectContaining({
          target: expect.objectContaining({ path: TEST_ROOT }),
          seedReference: { tabId: tabId, requestId: requestId, path: TEST_ROOT },
        }),
      )
      expect(requestFolderSizes).toHaveBeenCalledWith({
        paths: [windowsChildPath(TEST_ROOT, 'Alpha'), windowsChildPath(TEST_ROOT, 'Bravo')],
        mode: 'auto',
      })
    })
  })

  it('re-sorts the loaded listing by size once the session finishes loading under size sort', async () => {
    ipc.override(
      'begin_directory_session',
      sessionResponder({
        entries: [
          { ...rootFile('big.bin'), sizeBytes: 900 },
          { ...rootFile('huge.bin'), sizeBytes: 5000 },
          { ...rootFile('small.bin'), sizeBytes: 10 },
        ],
        sessionId: 5,
      }),
    )
    setPaneState('left', { sortKey: 'size', sortDirection: 'desc' })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'huge.bin',
      'big.bin',
      'small.bin',
    ])
  })

  it('ignores a stale resolved session begin after the pane navigates again', async () => {
    const staleBegin = createDeferred<BeginNavigationResponse>()
    ipc.override(
      'begin_directory_session',
      vi
        .fn<(request: BeginNavigationRequest) => Promise<BeginNavigationResponse>>()
        .mockImplementationOnce(() => staleBegin.promise)
        .mockImplementationOnce(async (request) =>
          sessionResponder({ entries: [rootFolder('Fresh')], sessionId: 2 })(request),
        ),
    )

    const firstNavigation = usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await Promise.resolve()
    await usePanesStore.getState().navigatePane('left', 'C:\\other')
    staleBegin.resolve(
      beginSessionResponse({
        tabId: leftTabId(),
        path: TEST_ROOT,
        entries: [rootFolder('Stale')],
      }),
    )
    await firstNavigation

    expect(usePanesStore.getState().panes.left.path).toBe('C:\\other')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Fresh',
    ])
  })

  it('ignores a stale listing error after the pane navigates again', async () => {
    const staleBegin = createDeferred<BeginNavigationResponse>()
    ipc.override(
      'begin_directory_session',
      vi
        .fn<(request: BeginNavigationRequest) => Promise<BeginNavigationResponse>>()
        .mockImplementationOnce(() => staleBegin.promise)
        .mockImplementationOnce(async (request) =>
          sessionResponder({ entries: [rootFolder('Fresh')], sessionId: 2 })(request),
        ),
    )

    const firstNavigation = usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await Promise.resolve()
    await usePanesStore.getState().navigatePane('left', 'C:\\other')
    staleBegin.reject(new Error('Stale failure'))
    await firstNavigation

    expect(usePanesStore.getState().panes.left.path).toBe('C:\\other')
    expect(usePanesStore.getState().panes.left.error).toBeNull()
    expect(usePanesStore.getState().panes.left.loading).toBe(false)
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Fresh',
    ])
  })
})
