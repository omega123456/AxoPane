import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { activeTab, useTabsStore } from '@/stores/tabs-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { tabInput } from '@/tests/utils/tab-fixtures'
import { listingsByPath } from '@/tests/utils/listings'
import { folderAt, leftTabId, resetPanesStoreTest } from './panes-store-helpers'

const SECOND_FOCUS_REQUEST_ID = 2

describe('panes-store tabs', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('opens, switches (single enumeration), and closes tabs', async () => {
    const listDir = vi.fn(
      listingsByPath({
        [TEST_ROOT]: [
          folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
          folderAt(windowsChildPath(TEST_ROOT, 'Beta')),
        ],
      }),
    )
    ipc.override('list_dir', listDir)

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().openTabFromPath('left', windowsChildPath(TEST_ROOT, 'Alpha'))
    expect(useTabsStore.getState().panes.left.tabs.map((tab) => tab.path)).toEqual([
      TEST_ROOT,
      windowsChildPath(TEST_ROOT, 'Alpha'),
    ])
    expect(usePanesStore.getState().panes.left.path).toBe(windowsChildPath(TEST_ROOT, 'Alpha'))

    const firstTabId = leftTabId()
    listDir.mockClear()
    await usePanesStore.getState().switchTab('left', firstTabId)
    expect(useTabsStore.getState().panes.left.activeTabIndex).toBe(0)
    expect(listDir.mock.calls.map(([request]) => request.path)).toEqual([TEST_ROOT])

    // switching to the already-active tab is a no-op activation
    await usePanesStore.getState().switchTab('left', firstTabId)
    expect(usePanesStore.getState().activePaneId).toBe('left')

    const secondTabId = useTabsStore.getState().panes.left.tabs[1].id
    await usePanesStore.getState().closeTab('left', secondTabId)
    expect(useTabsStore.getState().panes.left.tabs.map((tab) => tab.id)).toEqual([firstTabId])
  })

  it('moves tabs through one lifecycle, reloading only panes with changed active tabs', async () => {
    const listDir = vi.fn((payload: { path: string }) => ({ path: payload.path, entries: [] }))
    ipc.override('list_dir', listDir)
    const tabs = useTabsStore.getState()
    const first = tabs.panes.left.tabs[0].id
    const inactive = tabs.addTab('left', tabInput('C:\\inactive'))
    tabs.setActiveTab('left', first)

    await usePanesStore.getState().moveTab({
      sourcePaneId: 'left',
      tabId: inactive,
      destinationPaneId: 'right',
      destinationIndex: 1,
    })
    expect(listDir.mock.calls.map(([request]) => request.path)).toEqual(['C:\\inactive'])
    expect(usePanesStore.getState().activePaneId).toBe('right')
    expect(activeTab('left').id).toBe(first)
    expect(activeTab('right')).toMatchObject({ path: 'C:\\inactive' })
    expect(activeTab('right').id).toMatch(/^right-tab-/)

    const rightInitialPath = tabs.panes.right.tabs[0].path
    listDir.mockClear()
    await usePanesStore.getState().moveTab({
      sourcePaneId: 'right',
      tabId: activeTab('right').id,
      destinationPaneId: 'left',
      destinationIndex: 1,
    })
    expect(listDir.mock.calls.map(([request]) => request.path)).toEqual([
      'C:\\inactive',
      rightInitialPath,
    ])
    expect(usePanesStore.getState().activePaneId).toBe('left')
    expect(activeTab('left')).toMatchObject({ path: 'C:\\inactive' })
  })

  it('closes unlocked tabs beside a kept tab, reloading once when the active tab closes', async () => {
    const listDir = vi.fn((payload: { path: string }) => ({ path: payload.path, entries: [] }))
    ipc.override('list_dir', listDir)
    const tabs = useTabsStore.getState()
    const first = tabs.panes.left.tabs[0].id
    const locked = tabs.addTab('left', tabInput('C:\\locked'))
    const kept = tabs.addTab('left', tabInput('C:\\kept'))
    tabs.addTab('left', tabInput('C:\\right'))
    tabs.setTabLocked('left', locked, true)

    await usePanesStore.getState().closeTabsBeside('left', 'missing', 'left')
    await usePanesStore.getState().closeTabsBeside('left', kept, 'right')
    expect(useTabsStore.getState().panes.left.tabs.map((item) => item.id)).toEqual([
      first,
      locked,
      kept,
    ])
    expect(activeTab('left').id).toBe(kept)
    expect(listDir.mock.calls.map(([request]) => request.path)).toEqual(['C:\\kept'])

    listDir.mockClear()
    await usePanesStore.getState().closeTabsBeside('left', kept, 'left')
    expect(useTabsStore.getState().panes.left.tabs.map((item) => item.id)).toEqual([locked, kept])
    expect(listDir).not.toHaveBeenCalled()
  })

  it('keeps locked paths fixed and forks different-path navigation into an unlocked tab', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    const lockedId = leftTabId()
    usePanesStore.getState().setTabLocked('left', lockedId, true)

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(useTabsStore.getState().panes.left.tabs.map((tab) => tab.id)).toEqual([lockedId])

    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'Alpha'))
    const tabs = useTabsStore.getState().panes.left.tabs
    expect(tabs.map((tab) => ({ path: tab.path, locked: tab.locked }))).toEqual([
      { path: TEST_ROOT, locked: true },
      { path: windowsChildPath(TEST_ROOT, 'Alpha'), locked: false },
    ])
    expect(tabs[0].id).toBe(lockedId)

    await usePanesStore.getState().closeTab('left', lockedId)
    expect(useTabsStore.getState().panes.left.tabs.map((tab) => tab.path)).toEqual([
      TEST_ROOT,
      windowsChildPath(TEST_ROOT, 'Alpha'),
    ])
  })

  it('forks locked back navigation before mutating the locked tab history', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'Alpha'))
    const lockedId = leftTabId()
    usePanesStore.getState().setTabLocked('left', lockedId, true)

    await usePanesStore.getState().goBack('left')
    const tabs = useTabsStore.getState().panes.left.tabs
    expect(tabs[0]).toMatchObject({
      id: lockedId,
      path: windowsChildPath(TEST_ROOT, 'Alpha'),
      locked: true,
    })
    expect(tabs[1]).toMatchObject({ path: TEST_ROOT, locked: false })
  })

  it('bumps the focus request for the pane a new tab is opened into', async () => {
    expect(usePanesStore.getState().focusRequestId).toBe(0)
    expect(usePanesStore.getState().focusRequestPaneId).toBeNull()

    await usePanesStore.getState().openTabFromPath('right', TEST_ROOT)
    expect(usePanesStore.getState().focusRequestId).toBe(1)
    expect(usePanesStore.getState().focusRequestPaneId).toBe('right')
    expect(usePanesStore.getState().activePaneId).toBe('right')

    await usePanesStore.getState().openTabFromPath('left', windowsChildPath(TEST_ROOT, 'Alpha'))
    expect(usePanesStore.getState().focusRequestId).toBe(SECOND_FOCUS_REQUEST_ID)
    expect(usePanesStore.getState().focusRequestPaneId).toBe('left')
  })
})
