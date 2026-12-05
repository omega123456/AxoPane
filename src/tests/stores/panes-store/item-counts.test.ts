import { beforeEach, describe, expect, it } from 'vitest'
import { spyOnCommand } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { directoryEntry } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { setPaneState } from '@/tests/utils/stores'
import { fileAt, leftTabId, resetPanesStoreTest, visibleRows } from './panes-store-helpers'

const ALPHA_ITEM_COUNT = 2
const ZULU_ITEM_COUNT = 7

describe('panes-store passive item counts', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('requests only visible unknown-count directories within the bounded cap', async () => {
    const requestVisibleItemCounts = spyOnCommand('request_visible_item_counts')
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    setPaneState('left', {
      entries: [
        ...Array.from({ length: 205 }, (_, index) => directoryEntry(`${TEST_ROOT}\\Dir${index}`)),
        fileAt(windowsChildPath(TEST_ROOT, 'readme.txt')),
        directoryEntry(windowsChildPath(TEST_ROOT, 'Known'), { itemCount: 4 }),
      ],
    })

    await usePanesStore
      .getState()
      .requestVisibleItemCounts('left', { startIndex: 0, endIndex: 204, viewportCount: 204 })
    await usePanesStore
      .getState()
      .requestVisibleItemCounts('left', { startIndex: 0, endIndex: 204, viewportCount: 204 })

    expect(requestVisibleItemCounts.mock.calls).toEqual([
      [
        {
          context: expect.objectContaining({
            paneId: 'left',
            tabId: expect.any(String),
            requestId: expect.any(Number),
            path: TEST_ROOT,
          }),
          paths: Array.from({ length: 200 }, (_, index) => `${TEST_ROOT}\\Dir${index}`),
        },
      ],
    ])
  })

  it('applies current item-count events without reordering rows or changing focus', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    setPaneState('left', {
      entries: [
        directoryEntry(windowsChildPath(TEST_ROOT, 'Zulu')),
        directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha')),
        fileAt(windowsChildPath(TEST_ROOT, 'file.txt')),
      ],
      focusedEntryId: windowsChildPath(TEST_ROOT, 'Alpha'),
    })

    const beforeOrder = usePanesStore.getState().panes.left.entries.map((entry) => entry.name)
    const { listRequestId, path } = usePanesStore.getState().panes.left
    const tabId = leftTabId()
    usePanesStore.getState().applyItemCountEvents([
      {
        context: { paneId: 'left', tabId: tabId, requestId: listRequestId, path: path },
        results: [
          { path: windowsChildPath(TEST_ROOT, 'Alpha'), itemCount: 2 },
          { path: windowsChildPath(TEST_ROOT, 'Zulu'), itemCount: 7 },
        ],
        done: true,
      },
    ])

    const pane = usePanesStore.getState().panes.left
    expect(pane.entries.map((entry) => entry.name)).toEqual(beforeOrder)
    expect(
      pane.entries.find((entry) => entry.path === windowsChildPath(TEST_ROOT, 'Alpha'))?.itemCount,
    ).toBe(ALPHA_ITEM_COUNT)
    expect(
      pane.entries.find((entry) => entry.path === windowsChildPath(TEST_ROOT, 'Zulu'))?.itemCount,
    ).toBe(ZULU_ITEM_COUNT)
    expect(pane.focusedEntryId).toBe(windowsChildPath(TEST_ROOT, 'Alpha'))
  })

  it('re-arms passive counts after a watcher patch invalidates a known directory count', async () => {
    const requestVisibleItemCounts = spyOnCommand('request_visible_item_counts')
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    setPaneState('left', {
      entries: [directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha'))],
    })

    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(0, 0))
    const pane = usePanesStore.getState().panes.left
    const tabId = leftTabId()
    usePanesStore.getState().applyItemCountEvents([
      {
        context: { paneId: 'left', tabId: tabId, requestId: pane.listRequestId, path: pane.path },
        results: [{ path: windowsChildPath(TEST_ROOT, 'Alpha'), itemCount: 2 }],
        done: true,
      },
    ])
    usePanesStore.getState().applyDirPatch({
      tabId: tabId,
      path: TEST_ROOT,
      reason: 'watch',
      changed: [
        {
          path: windowsChildPath(TEST_ROOT, 'Alpha'),
          entry: directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha')),
        },
      ],
      removed: [],
    })

    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(0, 0))
    expect(requestVisibleItemCounts.mock.calls.map(([request]) => request.paths)).toEqual([
      [windowsChildPath(TEST_ROOT, 'Alpha')],
      [windowsChildPath(TEST_ROOT, 'Alpha')],
    ])
  })

  it('retries a cancelled passive path after fast viewport supersession', async () => {
    const requestVisibleItemCounts = spyOnCommand('request_visible_item_counts')
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    setPaneState('left', {
      entries: [
        directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha')),
        directoryEntry(windowsChildPath(TEST_ROOT, 'Bravo')),
      ],
    })

    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(0, 0))
    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(1, 1))
    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(0, 0))

    const requestedPaths = requestVisibleItemCounts.mock.calls.map(([request]) => request.paths)
    expect(requestedPaths).toEqual([
      [windowsChildPath(TEST_ROOT, 'Alpha')],
      [windowsChildPath(TEST_ROOT, 'Bravo')],
      [windowsChildPath(TEST_ROOT, 'Alpha')],
    ])
  })

  it('does not request passive counts while an explicit Items sort is counting', async () => {
    const requestVisibleItemCounts = spyOnCommand('request_visible_item_counts')
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    setPaneState('left', {
      itemsSortStatus: 'counting',
      entries: [directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha'))],
    })

    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(0, 0))
    expect(requestVisibleItemCounts).not.toHaveBeenCalled()
  })

  it('never requests passive filesystem counts for the trash virtual location', async () => {
    const requestVisibleItemCounts = spyOnCommand('request_visible_item_counts')
    await usePanesStore.getState().navigatePane('left', 'trash://')
    await usePanesStore
      .getState()
      .requestVisibleItemCounts('left', { startIndex: 0, endIndex: 10, viewportCount: 10 })
    expect(requestVisibleItemCounts).not.toHaveBeenCalled()
  })

  it('ignores stale item-count events when tab, request, or path context no longer matches', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    setPaneState('left', {
      entries: [directoryEntry(windowsChildPath(TEST_ROOT, 'Alpha'))],
    })

    const pane = usePanesStore.getState().panes.left
    const currentTabId = leftTabId()
    usePanesStore.getState().applyItemCountEvents([
      {
        context: {
          paneId: 'left',
          tabId: currentTabId,
          requestId: pane.listRequestId + 1,
          path: pane.path,
        },
        results: [{ path: windowsChildPath(TEST_ROOT, 'Alpha'), itemCount: 1 }],
        done: true,
      },
      {
        context: {
          paneId: 'left',
          tabId: 'left-tab-stale',
          requestId: pane.listRequestId,
          path: pane.path,
        },
        results: [{ path: windowsChildPath(TEST_ROOT, 'Alpha'), itemCount: 2 }],
        done: true,
      },
      {
        context: {
          paneId: 'left',
          tabId: currentTabId,
          requestId: pane.listRequestId,
          path: 'C:\\other',
        },
        results: [{ path: windowsChildPath(TEST_ROOT, 'Alpha'), itemCount: 3 }],
        done: true,
      },
    ])

    expect(usePanesStore.getState().panes.left.entries[0].itemCount).toBeNull()
  })
})
