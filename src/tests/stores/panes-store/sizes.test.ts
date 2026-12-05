import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { useTabsStore } from '@/stores/tabs-store'
import { useConfigStore } from '@/stores/config-store'
import { TRASH_PATH } from '@/lib/trash'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { EVERYTHING_INDEX_READY, macIndexStatus } from '@/tests/utils/index-status-fixtures'
import { listingsByPath } from '@/tests/utils/listings'
import { folderAt, resetPanesStoreTest } from './panes-store-helpers'

const KNOWN_FOLDER_SIZE_BYTES = 5

describe('panes-store folder sizes', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('requests a manual size for a focused folder only', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_size', request)
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    await usePanesStore.getState().requestManualSize('left', 'Beta') // a file -> ignored
    expect(request).not.toHaveBeenCalled()

    await usePanesStore.getState().requestManualSize('left', 'Alpha')
    expect(request.mock.calls).toEqual([[{ path: windowsChildPath(TEST_ROOT, 'Alpha') }]])
  })

  it('requests sizes for every folder in the pane, skipping files and already-pending paths', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    usePanesStore.setState((state) => ({
      pendingSizeRequests: {
        ...state.pendingSizeRequests,
        [windowsChildPath(TEST_ROOT, 'Alpha')]: true,
      },
    }))

    await usePanesStore.getState().calculateAllFolderSizes('left')

    expect(request).not.toHaveBeenCalled()

    usePanesStore.setState((state) => {
      const rest = { ...state.pendingSizeRequests }
      delete rest[windowsChildPath(TEST_ROOT, 'Alpha')]
      return { pendingSizeRequests: rest }
    })

    await usePanesStore.getState().calculateAllFolderSizes('left')

    expect(request.mock.calls).toEqual([[{ paths: [windowsChildPath(TEST_ROOT, 'Alpha')] }]])
  })

  it('clears pending size requests when calculating all folder sizes fails', async () => {
    ipc.override('request_folder_sizes', () => {
      throw new Error('request failed')
    })
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    await expect(usePanesStore.getState().calculateAllFolderSizes('left')).rejects.toThrow(
      'request failed',
    )
    expect(
      usePanesStore.getState().pendingSizeRequests[windowsChildPath(TEST_ROOT, 'Alpha')],
    ).toBeFalsy()
  })

  it('refresh keeps known sizes and re-requests them in refresh mode', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    usePanesStore.getState().applySizeStates([
      {
        path: windowsChildPath(TEST_ROOT, 'Alpha'),
        state: 'ready',
        source: 'everything',
        sizeBytes: 5,
      },
    ])
    request.mockClear()

    await usePanesStore.getState().refreshSizes('left')

    expect(
      usePanesStore.getState().sizeStates[windowsChildPath(TEST_ROOT, 'Alpha')]?.sizeBytes,
    ).toBe(KNOWN_FOLDER_SIZE_BYTES)
    // Eager sizing is off (no status yet): only folders with a result are
    // refreshed, bypassing the dedup that skips `ready` ones.
    expect(request).toHaveBeenLastCalledWith({
      paths: [windowsChildPath(TEST_ROOT, 'Alpha')],
      mode: 'refresh',
    })
    expect(usePanesStore.getState().pendingSizeRequests[windowsChildPath(TEST_ROOT, 'Alpha')]).toBe(
      true,
    )

    usePanesStore.setState({ sizeStates: {} })
    request.mockClear()
    await usePanesStore.getState().refreshSizes('left')
    expect(request).not.toHaveBeenCalled()

    // With automatic sizing every folder is refreshed, known or not.
    usePanesStore.setState({ folderSizeIndexStatus: macIndexStatus() })
    request.mockClear()
    await usePanesStore.getState().refreshSizes('left')
    expect(request).toHaveBeenLastCalledWith({
      paths: [windowsChildPath(TEST_ROOT, 'Alpha')],
      mode: 'refresh',
    })

    // Trash has no sizes to refresh.
    await usePanesStore.getState().navigatePane('left', TRASH_PATH)
    request.mockClear()
    await usePanesStore.getState().refreshSizes('left')
    expect(request).not.toHaveBeenCalled()
  })

  it('clears pending refresh requests when the refresh request fails', async () => {
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    ipc.override('request_folder_sizes', () => {
      throw new Error('refresh failed')
    })
    await expect(usePanesStore.getState().refreshSizes('left')).rejects.toThrow('refresh failed')
    expect(
      usePanesStore.getState().pendingSizeRequests[windowsChildPath(TEST_ROOT, 'Alpha')],
    ).toBeFalsy()
  })

  it('a calculating event marks a ready value refreshing instead of clearing it', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    const path = windowsChildPath(TEST_ROOT, 'Alpha')
    const apply = usePanesStore.getState().applySizeStates
    apply([{ path: path, state: 'calculating', source: 'index', sizeBytes: null }])
    expect(usePanesStore.getState().sizeStates[path]?.state).toBe('calculating')

    apply([
      {
        path: path,
        state: 'ready',
        source: 'index',
        sizeBytes: 9,
        isLowerBound: true,
        skippedRoots: ['Documents'],
        skippedMore: 2,
      },
    ])
    apply([{ path: path, state: 'calculating', source: 'index', sizeBytes: null }])
    expect(usePanesStore.getState().sizeStates[path]).toEqual({
      state: 'ready',
      source: 'index',
      sizeBytes: 9,
      isLowerBound: true,
      skippedRoots: ['Documents'],
      skippedMore: 2,
      naReason: undefined,
      refreshing: true,
    })

    apply([{ path: path, state: 'na', source: 'index', sizeBytes: null, naReason: 'denied' }])
    expect(usePanesStore.getState().sizeStates[path]).toMatchObject({
      state: 'na',
      naReason: 'denied',
    })
    expect(usePanesStore.getState().sizeStates[path]?.refreshing).toBeUndefined()
  })

  it('reports the pane subscription set before auto requests, and clears it for Trash', async () => {
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })
    const calls: string[] = []
    const subscribe = vi.fn((payload: { currentPath: string | null; folderPaths: string[] }) => {
      calls.push(`subscribe:${payload.folderPaths.length}`)
    })
    ipc.override('set_size_subscriptions', subscribe)
    ipc.override('request_folder_sizes', () => {
      calls.push('request')
    })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(subscribe).toHaveBeenLastCalledWith({
      paneId: 'left',
      currentPath: TEST_ROOT,
      folderPaths: [windowsChildPath(TEST_ROOT, 'Alpha')],
    })
    expect(calls).toEqual(['subscribe:1', 'request'])

    await usePanesStore.getState().navigatePane('left', TRASH_PATH)
    expect(subscribe).toHaveBeenLastCalledWith({
      paneId: 'left',
      currentPath: null,
      folderPaths: [],
    })

    // Without automatic sizing the set is still reported (so manually
    // calculated sizes update live), but nothing is requested.
    useConfigStore.setState({ autoFolderSize: false })
    calls.length = 0
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(subscribe).toHaveBeenLastCalledWith({
      paneId: 'left',
      currentPath: TEST_ROOT,
      folderPaths: [windowsChildPath(TEST_ROOT, 'Alpha')],
    })
    expect(calls).toEqual(['subscribe:1'])
  })

  it('a failed subscription report only logs and still requests sizes', async () => {
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('set_size_subscriptions', () => {
      throw new Error('subscribe failed')
    })
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(request).toHaveBeenCalledWith({
      paths: [windowsChildPath(TEST_ROOT, 'Alpha')],
      mode: 'auto',
    })
  })

  it('applySizeStates is a no-op for an empty batch', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    const sizeStatesBefore = usePanesStore.getState().sizeStates

    usePanesStore.getState().applySizeStates([])

    expect(usePanesStore.getState().sizeStates).toBe(sizeStatesBefore)
  })

  it('closing the active tab clears the pane subscription set before the next listing', async () => {
    const subscribe = vi.fn(() => undefined)
    ipc.override('set_size_subscriptions', subscribe)
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().openTabFromPath('left', windowsChildPath(TEST_ROOT, 'Alpha'))
    const tabs = useTabsStore.getState().panes.left.tabs
    const active = tabs[useTabsStore.getState().panes.left.activeTabIndex]
    subscribe.mockClear()

    await usePanesStore.getState().closeTab('left', active.id)

    expect(subscribe.mock.calls[0]).toEqual([
      { paneId: 'left', currentPath: null, folderPaths: [] },
    ])
    expect(subscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ paneId: 'left', currentPath: TEST_ROOT }),
    )
  })

  it('cancels in-flight folder-size jobs for the folder it navigates away from', async () => {
    const cancel = vi.fn((payload: { paths: string[] }) => ({ cancelled: payload.paths.length }))
    ipc.override('cancel_sizes', cancel)
    ipc.override('request_folder_sizes', () => undefined)
    ipc.override(
      'list_dir',
      listingsByPath({
        [TEST_ROOT]: [
          folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
          folderAt(windowsChildPath(TEST_ROOT, 'Beta')),
        ],
      }),
    )
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(usePanesStore.getState().pendingSizeRequests[windowsChildPath(TEST_ROOT, 'Alpha')]).toBe(
      true,
    )

    // Alpha is actively calculating; cancellation should drop its transient state.
    usePanesStore.getState().applySizeStates([
      {
        path: windowsChildPath(TEST_ROOT, 'Alpha'),
        state: 'calculating',
        source: 'everything',
        sizeBytes: null,
      },
    ])

    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'child'))

    expect(cancel).toHaveBeenCalledWith({
      paths: [windowsChildPath(TEST_ROOT, 'Alpha'), windowsChildPath(TEST_ROOT, 'Beta')],
    })
    expect(
      usePanesStore.getState().pendingSizeRequests[windowsChildPath(TEST_ROOT, 'Alpha')],
    ).toBeFalsy()
    expect(
      usePanesStore.getState().pendingSizeRequests[windowsChildPath(TEST_ROOT, 'Beta')],
    ).toBeFalsy()
    expect(
      usePanesStore.getState().sizeStates[windowsChildPath(TEST_ROOT, 'Alpha')],
    ).toBeUndefined()
  })

  it('leaves size jobs running for a folder still shown in the other pane', async () => {
    const cancel = vi.fn((payload: { paths: string[] }) => ({ cancelled: payload.paths.length }))
    ipc.override('cancel_sizes', cancel)
    ipc.override('request_folder_sizes', () => undefined)
    ipc.override(
      'list_dir',
      listingsByPath({ [TEST_ROOT]: [folderAt(windowsChildPath(TEST_ROOT, 'Alpha'))] }),
    )
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    // Both panes land on C:\root, so Alpha is shared.
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().navigatePane('right', TEST_ROOT)

    // Leaving C:\root in the left pane must not cancel Alpha — the right pane
    // still shows it.
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'child'))
    expect(cancel).not.toHaveBeenCalled()
  })
})
