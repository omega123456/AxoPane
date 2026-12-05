import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import type { ActiveItemsSortResponse } from '@/lib/types/ipc'
import { directoryEntry } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { setPaneState } from '@/tests/utils/stores'
import { withFakeTimers } from '@/tests/utils/timers'
import { createDeferred } from '@/tests/utils/deferred'
import {
  FILTER_AND_SESSION_DEBOUNCE_MS,
  applyLeftWatchPatch,
  fileAt,
  folderAt,
  leftTabId,
  resetPanesStoreTest,
} from './panes-store-helpers'

describe('panes-store active items sort', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('counts then applies the final backend items order without progressive reordering', async () => {
    const sortActiveItems = vi.fn(() => ({
      kind: 'ready' as const,
      context: {
        paneId: 'left',
        tabId: leftTabId(),
        requestId: usePanesStore.getState().panes.left.listRequestId,
        path: TEST_ROOT,
      },
      path: TEST_ROOT,
      entries: [
        directoryEntry(windowsChildPath(TEST_ROOT, 'Zulu'), { itemCount: 7 }),
        directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha'), { itemCount: 2 }),
        fileAt(windowsChildPath(TEST_ROOT, 'file.txt')),
      ],
    }))
    ipc.override('sort_active_items', sortActiveItems)
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    setPaneState('left', {
      entries: [
        directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha')),
        directoryEntry(windowsChildPath(TEST_ROOT, 'Zulu')),
        fileAt(windowsChildPath(TEST_ROOT, 'file.txt')),
      ],
      focusedEntryId: windowsChildPath(TEST_ROOT, 'Alpha'),
    })

    await usePanesStore.getState().setSort('left', 'items')

    const pane = usePanesStore.getState().panes.left
    expect(sortActiveItems.mock.calls).toEqual([
      [
        expect.objectContaining({
          context: expect.objectContaining({ path: TEST_ROOT }),
          sortDirection: 'desc',
        }),
      ],
    ])
    expect(pane.entries.map((entry) => entry.name)).toEqual(['Zulu', 'Alpha', 'file.txt'])
    expect(pane.focusedEntryId).toBe(windowsChildPath(TEST_ROOT, 'Alpha'))
    expect(pane.itemsSortStatus).toBe('complete')
  })

  it('rejects stale active items results after navigation', async () => {
    const staleSort = createDeferred<ActiveItemsSortResponse>()
    ipc.override(
      'sort_active_items',
      vi
        .fn<() => Promise<ActiveItemsSortResponse>>()
        .mockImplementationOnce(() => staleSort.promise)
        .mockImplementation(async () => ({
          kind: 'ready' as const,
          context: {
            paneId: 'left',
            tabId: leftTabId(),
            requestId: usePanesStore.getState().panes.left.listRequestId,
            path: usePanesStore.getState().panes.left.path,
          },
          path: usePanesStore.getState().panes.left.path,
          entries: [
            directoryEntry('C:\\other\\Alpha', { itemCount: 1 }),
            folderAt('C:\\other\\Beta'),
          ],
        })),
    )
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    setPaneState('left', {
      entries: [directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha'))],
    })

    const startingPane = usePanesStore.getState().panes.left
    const startingTabId = leftTabId()
    const sortPromise = usePanesStore.getState().setSort('left', 'items')
    await Promise.resolve()
    await usePanesStore.getState().navigatePane('left', 'C:\\other')
    staleSort.resolve({
      kind: 'ready',
      context: {
        paneId: 'left',
        tabId: startingTabId,
        requestId: startingPane.listRequestId,
        path: TEST_ROOT,
      },
      path: TEST_ROOT,
      entries: [directoryEntry(windowsChildPath(TEST_ROOT, 'Zulu'), { itemCount: 9 })],
    })
    await sortPromise

    expect(usePanesStore.getState().panes.left.path).toBe('C:\\other')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
    ])
  })

  it('keeps the newest same-context Items-sort terminal state when an older request fails', async () => {
    const oldestSort = createDeferred<ActiveItemsSortResponse>()
    const newestSort = createDeferred<ActiveItemsSortResponse>()
    ipc.override(
      'sort_active_items',
      vi
        .fn<() => Promise<ActiveItemsSortResponse>>()
        .mockImplementationOnce(() => oldestSort.promise)
        .mockImplementationOnce(() => newestSort.promise),
    )
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    const pane = usePanesStore.getState().panes.left
    const tabId = leftTabId()
    const first = usePanesStore.getState().setSort('left', 'items')
    await Promise.resolve()
    usePanesStore
      .getState()
      .applyDirPatch({ tabId: tabId, path: pane.path, reason: 'watch', changed: [], removed: [] })
    await Promise.resolve()
    newestSort.resolve({
      kind: 'ready',
      context: { paneId: 'left', tabId: tabId, requestId: pane.listRequestId, path: pane.path },
      path: pane.path,
      entries: [directoryEntry(windowsChildPath(TEST_ROOT, 'Newest'), { itemCount: 2 })],
    })
    await Promise.resolve()
    oldestSort.reject(new Error('old request failed'))
    await first
    const finalPane = usePanesStore.getState().panes.left
    expect(finalPane.entries.map((entry) => entry.name)).toEqual(['Newest'])
    expect(finalPane.itemsSortStatus).toBe('complete')
    expect(finalPane.error).toBeNull()
  })

  it('routes reloads and watcher invalidations through the active items sort path', async () => {
    const sortActiveItems = vi.fn(() => ({
      kind: 'ready' as const,
      context: {
        paneId: 'left',
        tabId: leftTabId(),
        requestId: usePanesStore.getState().panes.left.listRequestId,
        path: TEST_ROOT,
      },
      path: TEST_ROOT,
      entries: [
        directoryEntry(windowsChildPath(TEST_ROOT, 'Newer'), { itemCount: 11 }),
        directoryEntry(windowsChildPath(TEST_ROOT, 'Older'), { itemCount: 3 }),
      ],
    }))
    ipc.override('sort_active_items', sortActiveItems)
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().setSort('left', 'items')
    sortActiveItems.mockClear()

    await usePanesStore.getState().reloadPane('left')
    expect(sortActiveItems.mock.calls).toEqual([
      [expect.objectContaining({ context: expect.objectContaining({ path: TEST_ROOT }) })],
    ])

    applyLeftWatchPatch(TEST_ROOT, {
      changed: [
        {
          path: windowsChildPath(TEST_ROOT, 'Draft'),
          entry: directoryEntry(windowsChildPath(TEST_ROOT, 'Draft')),
        },
      ],
      removed: [],
    })
    await Promise.resolve()
    expect(sortActiveItems.mock.calls).toEqual([
      [expect.objectContaining({ context: expect.objectContaining({ path: TEST_ROOT }) })],
      [expect.objectContaining({ context: expect.objectContaining({ path: TEST_ROOT }) })],
    ])
    expect(usePanesStore.getState().panes.left.itemsSortStatus).toBe('counting')
  })

  it('uses the active items sort path for filter settles and preserves order on failures', async () => {
    const sortActiveItems = vi.fn(() => {
      throw new Error('count failed')
    })
    ipc.override('sort_active_items', sortActiveItems)
    await withFakeTimers(async () => {
      await usePanesStore.getState().navigatePane('left', TEST_ROOT)
      setPaneState('left', {
        sortKey: 'items',
        sortDirection: 'desc',
        itemsSortStatus: 'idle',
        entries: [
          directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha')),
          directoryEntry(windowsChildPath(TEST_ROOT, 'Zulu')),
        ],
      })

      usePanesStore.getState().setFilterDraft('left', 'Al')
      await vi.advanceTimersByTimeAsync(FILTER_AND_SESSION_DEBOUNCE_MS)

      const pane = usePanesStore.getState().panes.left
      expect(sortActiveItems).toHaveBeenCalled()
      expect(pane.entries.map((entry) => entry.name)).toEqual(['Alpha', 'Beta'])
      expect(pane.itemsSortStatus).toBe('failed')
      expect(pane.error).toBe('count failed')
    })
  })
})
