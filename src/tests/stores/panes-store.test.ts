import { beforeEach, vi } from 'vitest'
import { echoSavedConfig, echoSavedSession, ipc, spyOnCommand } from '@/tests/ipc-mock'
import { getParentPath, schedulePersistSession, usePanesStore } from '@/stores/panes-store'
import { useRecentFoldersStore } from '@/stores/recent-folders-store'
import { useSelectionStore } from '@/stores/selection-store'
import { activeTab, useTabsStore } from '@/stores/tabs-store'
import { useConfigStore } from '@/stores/config-store'
import type { TreeNodeState } from '@/stores/panes/pane-state'
import { TRASH_PATH } from '@/lib/trash'
import {
  SESSION_PAGE_SIZE,
  type ActiveItemsSortResponse,
  type BeginNavigationRequest,
  type BeginNavigationResponse,
  type DirectoryEntry,
  type DirPatchEvent,
  type ListDirRequest,
  type ListDirResponse,
  type ListTreeChildrenRequest,
  type ListTreeChildrenResponse,
  type SessionRangeResponse,
  type VolumeInfo,
} from '@/lib/types/ipc'
import { directoryEntry, entryNameOf, fileEntry } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import {
  EVERYTHING_INDEX_READY,
  EVERYTHING_INDEX_UNAVAILABLE,
  macIndexStatus,
} from '@/tests/utils/index-status-fixtures'
import { volumeInfo } from '@/tests/utils/volume-fixtures'
import { tabInput } from '@/tests/utils/tab-fixtures'
import { listingsByPath, type ListingsByPath } from '@/tests/utils/listings'
import { resetAppStores, selectEntries, setPaneState } from '@/tests/utils/stores'
import { withFakeTimers } from '@/tests/utils/timers'
import { createDeferred } from '@/tests/utils/deferred'
import { beginSessionResponse, sessionBaseline } from '@/tests/utils/session-fixtures'

type SessionResponderSpec = {
  entries: DirectoryEntry[]
  sessionId: number
}

const ICON_DATA_URL = 'data:image/png;base64,abc'
const FAILING_PATH = 'C:\\fail'
const ACCESS_DENIED = 'Access is denied'

function folderAt(path: string): DirectoryEntry {
  return directoryEntry(path, { itemCount: 1 })
}

function fileAt(path: string): DirectoryEntry {
  return fileEntry(path, { sizeBytes: 100 })
}

function rootFolder(name: string): DirectoryEntry {
  return { ...folderAt(windowsChildPath(TEST_ROOT, name)), id: name }
}

function rootFile(name: string): DirectoryEntry {
  return { ...fileAt(windowsChildPath(TEST_ROOT, name)), id: name }
}

function treeNode(path: string, overrides: Partial<TreeNodeState> = {}): TreeNodeState {
  return {
    id: path,
    name: entryNameOf(path),
    path: path,
    parentPath: getParentPath(path),
    children: [],
    expanded: false,
    loaded: false,
    ...overrides,
  }
}

function responder(request: ListDirRequest): ListDirResponse {
  if (request.path === FAILING_PATH) {
    throw new Error(ACCESS_DENIED)
  }
  return { path: request.path, entries: [rootFolder('Alpha'), rootFile('Beta')] }
}

function treeResponder(request: ListTreeChildrenRequest): ListTreeChildrenResponse {
  if (request.path === FAILING_PATH) {
    throw new Error(ACCESS_DENIED)
  }
  return {
    path: request.path,
    children: [{ name: 'Alpha', path: 'C:\\root\\Alpha', expandability: 'empty' }],
  }
}

function serveRootListings(entriesByPath: ListingsByPath) {
  ipc.override('list_dir', listingsByPath(entriesByPath, responder))
}

function overrideTreeChildren(childPathByParent: Record<string, string>) {
  ipc.override('list_tree_children', (request) => {
    const childPath = childPathByParent[request.path]
    if (childPath === undefined) {
      return { path: request.path, children: [] }
    }
    const expandability = childPath in childPathByParent ? 'nonEmpty' : 'empty'
    return {
      path: request.path,
      children: [{ name: childPath, path: childPath, expandability: expandability }],
    }
  })
}

function initializeBothPanesAt(path: string, volumes: VolumeInfo[]) {
  usePanesStore.getState().initialize({
    session: { activePane: 'left', leftPath: path, rightPath: path },
    showHiddenFiles: false,
    folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
    volumes: volumes,
  })
}

function leftTabId() {
  return useTabsStore.getState().panes.left.tabs[0].id
}

function applyLeftWatchPatch(path: string, change: Pick<DirPatchEvent, 'changed' | 'removed'>) {
  usePanesStore
    .getState()
    .applyDirPatch({ tabId: leftTabId(), path: path, reason: 'watch', ...change })
}

function sessionResponder(spec: SessionResponderSpec) {
  return (request: BeginNavigationRequest) =>
    beginSessionResponse({
      paneId: request.paneId,
      tabId: request.tabId,
      path: request.path,
      entries: spec.entries,
      baseline: sessionBaseline({ sessionId: spec.sessionId, navigationRevision: spec.sessionId }),
    })
}

function visibleRows(startIndex: number, endIndex: number) {
  return { startIndex: startIndex, endIndex: endIndex, viewportCount: 0 }
}

beforeEach(() => {
  ipc.install()
  resetAppStores()
  useConfigStore.setState({ autoFolderSize: true })
  ipc.override('list_dir', responder)
  ipc.override('list_tree_children', treeResponder)
  echoSavedSession()
})

describe('panes-store navigation', () => {
  it('navigates, sorts, and records an error', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
    ])

    await usePanesStore.getState().setSort('left', 'name')
    expect(usePanesStore.getState().panes.left.sortDirection).toBe('desc')

    await usePanesStore.getState().setSort('left', 'size')
    expect(usePanesStore.getState().panes.left.sortKey).toBe('size')

    await usePanesStore.getState().navigatePane('left', 'C:\\fail')
    expect(usePanesStore.getState().panes.left.error).toBe('Access is denied')
  })

  it('goes up to the parent path', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\child')
    await usePanesStore.getState().goUp('left')
    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root')
  })

  it('restores the previously selected folder as the keyboard focus when returning to its parent', async () => {
    serveRootListings({
      'C:\\root': [
        folderAt('C:\\root\\Alpha'),
        folderAt('C:\\root\\Beta'),
        folderAt('C:\\root\\Gamma'),
        folderAt('C:\\root\\Delta'),
      ],
      'C:\\root\\Gamma': [
        folderAt('C:\\root\\Gamma\\Nested A'),
        folderAt('C:\\root\\Gamma\\Nested B'),
      ],
    })

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    selectEntries('left', ['C:\\root\\Gamma'])
    usePanesStore.getState().setFocusedEntry('left', 'C:\\root\\Gamma')

    await usePanesStore.getState().navigatePane('left', 'C:\\root\\Gamma')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('C:\\root\\Gamma\\Nested A')

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('C:\\root\\Gamma')
  })

  it('selects, focuses, and requests a reveal for the folder left behind when going up', async () => {
    serveRootListings({
      'C:\\root': [folderAt('C:\\root\\Alpha'), folderAt('C:\\root\\Gamma')],
      'C:\\root\\Gamma': [folderAt('C:\\root\\Gamma\\Nested')],
    })

    await usePanesStore.getState().navigatePane('left', 'C:\\root\\Gamma')
    // Selecting something inside the child must not defeat the reveal: the
    // parent listing still highlights the folder we came back from.
    selectEntries('left', ['C:\\root\\Gamma\\Nested'])

    await usePanesStore.getState().goUp('left')

    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('C:\\root\\Gamma')
    expect(useSelectionStore.getState().selections.left).toEqual({
      selectedIds: ['C:\\root\\Gamma'],
      anchorId: 'C:\\root\\Gamma',
      focusedId: 'C:\\root\\Gamma',
    })
    expect(usePanesStore.getState().revealScrollRequests.left).toBeGreaterThan(0)
  })

  it('highlights the folder returned from when going back lands on its parent', async () => {
    serveRootListings({
      'C:\\root': [folderAt('C:\\root\\Alpha'), folderAt('C:\\root\\Gamma')],
      'C:\\root\\Gamma': [folderAt('C:\\root\\Gamma\\Nested')],
    })

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\Gamma')
    selectEntries('left', ['C:\\root\\Gamma\\Nested'])

    await usePanesStore.getState().goBack('left')

    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('C:\\root\\Gamma')
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['C:\\root\\Gamma'])
  })

  it('does not reveal anything when a history step lands on a non-parent path', async () => {
    ipc.override('list_dir', (payload) => ({
      path: payload.path,
      entries: [folderAt(`${payload.path}\\Alpha`), folderAt(`${payload.path}\\Beta`)],
    }))

    await usePanesStore.getState().navigatePane('left', 'C:\\root\\one')
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\two')

    await usePanesStore.getState().goBack('left')

    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root\\one')
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([])
    expect(usePanesStore.getState().revealScrollRequests.left).toBeUndefined()
  })

  it('debounces filter draft then applies it', async () => {
    await withFakeTimers(async () => {
      await usePanesStore.getState().navigatePane('left', 'C:\\root')
      usePanesStore.getState().setFilterDraft('left', 'Al')
      expect(usePanesStore.getState().panes.left.typing).toBe(true)
      await vi.advanceTimersByTimeAsync(250)
      expect(usePanesStore.getState().panes.left.filterApplied).toBe('Al')
      expect(usePanesStore.getState().panes.left.typing).toBe(false)

      usePanesStore.getState().setFilterDraft('left', 'X')
      usePanesStore.getState().clearFilter('left')
      expect(usePanesStore.getState().panes.left.filterApplied).toBe('')
    })
  })

  it('clears the active filter when entering a fresh folder', async () => {
    const listDir = vi.fn(responder)
    ipc.override('list_dir', listDir)
    setPaneState('left', {
      path: 'C:\\root',
      filterDraft: 'report',
      filterApplied: 'report',
      typing: true,
    })

    await usePanesStore.getState().navigatePane('left', 'C:\\root\\child')

    expect(usePanesStore.getState().panes.left.filterDraft).toBe('')
    expect(usePanesStore.getState().panes.left.filterApplied).toBe('')
    expect(usePanesStore.getState().panes.left.typing).toBe(false)
    expect(listDir).toHaveBeenCalledWith(expect.objectContaining({ filter: '' }))
  })

  it('requests a manual size for a focused folder only', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_size', request)
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    await usePanesStore.getState().requestManualSize('left', 'Beta') // a file -> ignored
    expect(request).not.toHaveBeenCalled()

    await usePanesStore.getState().requestManualSize('left', 'Alpha')
    expect(request).toHaveBeenCalledOnce()
  })

  it('requests sizes for every folder in the pane, skipping files and already-pending paths', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    usePanesStore.setState((state) => ({
      pendingSizeRequests: { ...state.pendingSizeRequests, 'C:\\root\\Alpha': true },
    }))

    await usePanesStore.getState().calculateAllFolderSizes('left')

    expect(request).not.toHaveBeenCalled()

    usePanesStore.setState((state) => {
      const rest = { ...state.pendingSizeRequests }
      delete rest['C:\\root\\Alpha']
      return { pendingSizeRequests: rest }
    })

    await usePanesStore.getState().calculateAllFolderSizes('left')

    expect(request).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledWith({ paths: ['C:\\root\\Alpha'] })
  })

  it('clears pending size requests when calculating all folder sizes fails', async () => {
    ipc.override('request_folder_sizes', () => {
      throw new Error('request failed')
    })
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    await expect(usePanesStore.getState().calculateAllFolderSizes('left')).rejects.toThrow(
      'request failed',
    )
    expect(usePanesStore.getState().pendingSizeRequests['C:\\root\\Alpha']).toBeFalsy()
  })

  it('sorts locally without reloading the pane or re-requesting sizes', async () => {
    const listDir = vi.fn(() => ({
      path: 'C:\\root',
      entries: [folderAt('C:\\root\\Alpha'), folderAt('C:\\root\\Beta')],
    }))
    const setTabWatch = vi.fn(() => undefined)
    const requestFolderSizes = vi.fn(() => undefined)
    ipc.override('list_dir', listDir)
    ipc.override('set_tab_watch', setTabWatch)
    ipc.override('request_folder_sizes', requestFolderSizes)
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    listDir.mockClear()
    setTabWatch.mockClear()
    requestFolderSizes.mockClear()

    await usePanesStore.getState().setSort('left', 'name')

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Beta',
      'Alpha',
    ])
    expect(usePanesStore.getState().panes.left.sortDirection).toBe('desc')
    expect(useTabsStore.getState().panes.left.tabs[0]?.sortDirection).toBe('desc')
    expect(listDir).not.toHaveBeenCalled()
    expect(setTabWatch).not.toHaveBeenCalled()
    expect(requestFolderSizes).not.toHaveBeenCalled()
  })

  it('requests normal listings and watches without synchronous item counts', async () => {
    const listDir = vi.fn(() => ({
      path: 'C:\\root',
      entries: [folderAt('C:\\root\\Alpha'), fileAt('C:\\root\\Beta')],
    }))
    const setTabWatch = vi.fn(() => undefined)
    ipc.override('list_dir', listDir)
    ipc.override('set_tab_watch', setTabWatch)

    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    expect(listDir).toHaveBeenLastCalledWith(expect.objectContaining({ includeItemCounts: false }))
    expect(setTabWatch).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({ includeItemCounts: false }),
        seedReference: expect.objectContaining({
          path: 'C:\\root',
          requestId: expect.any(Number),
          tabId: expect.any(String),
        }),
      }),
    )
  })

  it('sorts by type in both directions locally', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [
        { ...fileAt('C:\\root\\notes.txt'), typeLabel: 'TXT file' },
        { ...fileAt('C:\\root\\archive.zip'), typeLabel: 'ZIP file' },
        { ...fileAt('C:\\root\\app.exe'), typeLabel: 'EXE file' },
      ],
    }))

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().setSort('left', 'type')

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'app.exe',
      'notes.txt',
      'archive.zip',
    ])

    await usePanesStore.getState().setSort('left', 'type')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'archive.zip',
      'notes.txt',
      'app.exe',
    ])
  })

  it('keeps size-sorted panes stable while folder sizes stream in, then re-sorts on demand', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [
        folderAt('C:\\root\\Zulu'),
        folderAt('C:\\root\\Gamma'),
        folderAt('C:\\root\\Beta'),
        folderAt('C:\\root\\Alpha'),
      ],
    }))

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().setSort('left', 'size')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Zulu',
    ])

    usePanesStore.getState().applySizeStates([
      {
        path: 'C:\\root\\Zulu',
        state: 'ready',
        source: 'everything',
        sizeBytes: 10,
      },
      {
        path: 'C:\\root\\Alpha',
        state: 'ready',
        source: 'everything',
        sizeBytes: 50,
      },
      {
        path: 'C:\\root\\Beta',
        state: 'calculating',
        source: 'everything',
        sizeBytes: null,
      },
    ])

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Zulu',
    ])

    await usePanesStore.getState().setSort('left', 'size')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Zulu',
      'Alpha',
      'Beta',
      'Gamma',
    ])
  })

  it('refresh keeps known sizes and re-requests them in refresh mode', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    usePanesStore.getState().applySizeStates([
      {
        path: 'C:\\root\\Alpha',
        state: 'ready',
        source: 'everything',
        sizeBytes: 5,
      },
    ])
    request.mockClear()

    await usePanesStore.getState().refreshSizes('left')

    expect(usePanesStore.getState().sizeStates['C:\\root\\Alpha']?.sizeBytes).toBe(5)
    // Eager sizing is off (no status yet): only folders with a result are
    // refreshed, bypassing the dedup that skips `ready` ones.
    expect(request).toHaveBeenLastCalledWith({
      paths: ['C:\\root\\Alpha'],
      mode: 'refresh',
    })
    expect(usePanesStore.getState().pendingSizeRequests['C:\\root\\Alpha']).toBe(true)

    usePanesStore.setState({ sizeStates: {} })
    request.mockClear()
    await usePanesStore.getState().refreshSizes('left')
    expect(request).not.toHaveBeenCalled()

    // With automatic sizing every folder is refreshed, known or not.
    usePanesStore.setState({ folderSizeIndexStatus: macIndexStatus() })
    request.mockClear()
    await usePanesStore.getState().refreshSizes('left')
    expect(request).toHaveBeenLastCalledWith({ paths: ['C:\\root\\Alpha'], mode: 'refresh' })

    // Trash has no sizes to refresh.
    await usePanesStore.getState().navigatePane('left', TRASH_PATH)
    request.mockClear()
    await usePanesStore.getState().refreshSizes('left')
    expect(request).not.toHaveBeenCalled()
  })

  it('clears pending refresh requests when the refresh request fails', async () => {
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    ipc.override('request_folder_sizes', () => {
      throw new Error('refresh failed')
    })
    await expect(usePanesStore.getState().refreshSizes('left')).rejects.toThrow('refresh failed')
    expect(usePanesStore.getState().pendingSizeRequests['C:\\root\\Alpha']).toBeFalsy()
  })

  it('a calculating event marks a ready value refreshing instead of clearing it', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    const path = 'C:\\root\\Alpha'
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

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(subscribe).toHaveBeenLastCalledWith({
      paneId: 'left',
      currentPath: 'C:\\root',
      folderPaths: ['C:\\root\\Alpha'],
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
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(subscribe).toHaveBeenLastCalledWith({
      paneId: 'left',
      currentPath: 'C:\\root',
      folderPaths: ['C:\\root\\Alpha'],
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
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(request).toHaveBeenCalledWith({ paths: ['C:\\root\\Alpha'], mode: 'auto' })
  })

  it('applySizeStates is a no-op for an empty batch', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    const sizeStatesBefore = usePanesStore.getState().sizeStates

    usePanesStore.getState().applySizeStates([])

    expect(usePanesStore.getState().sizeStates).toBe(sizeStatesBefore)
  })

  it('closing the active tab clears the pane subscription set before the next listing', async () => {
    const subscribe = vi.fn(() => undefined)
    ipc.override('set_size_subscriptions', subscribe)
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().openTabFromPath('left', 'C:\\root\\Alpha')
    const tabs = useTabsStore.getState().panes.left.tabs
    const active = tabs[useTabsStore.getState().panes.left.activeTabIndex]
    subscribe.mockClear()

    await usePanesStore.getState().closeTab('left', active.id)

    expect(subscribe.mock.calls[0]).toEqual([
      { paneId: 'left', currentPath: null, folderPaths: [] },
    ])
    expect(subscribe).toHaveBeenLastCalledWith(
      expect.objectContaining({ paneId: 'left', currentPath: 'C:\\root' }),
    )
  })

  it('opens, switches (single enumeration), and closes tabs', async () => {
    const listDir = vi.fn(
      listingsByPath({ 'C:\\root': [folderAt('C:\\root\\Alpha'), folderAt('C:\\root\\Beta')] }),
    )
    ipc.override('list_dir', listDir)

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().openTabFromPath('left', 'C:\\root\\Alpha')
    expect(useTabsStore.getState().panes.left.tabs).toHaveLength(2)
    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root\\Alpha')

    const firstTabId = leftTabId()
    listDir.mockClear()
    await usePanesStore.getState().switchTab('left', firstTabId)
    expect(useTabsStore.getState().panes.left.activeTabIndex).toBe(0)
    expect(listDir).toHaveBeenCalledTimes(1)

    // switching to the already-active tab is a no-op activation
    await usePanesStore.getState().switchTab('left', firstTabId)
    expect(usePanesStore.getState().activePaneId).toBe('left')

    const secondTabId = useTabsStore.getState().panes.left.tabs[1].id
    await usePanesStore.getState().closeTab('left', secondTabId)
    expect(useTabsStore.getState().panes.left.tabs).toHaveLength(1)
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
    expect(listDir).toHaveBeenCalledTimes(1)
    expect(usePanesStore.getState().activePaneId).toBe('right')
    expect(activeTab('left').id).toBe(first)
    expect(activeTab('right')).toMatchObject({ path: 'C:\\inactive' })
    expect(activeTab('right').id).toMatch(/^right-tab-/)

    listDir.mockClear()
    await usePanesStore.getState().moveTab({
      sourcePaneId: 'right',
      tabId: activeTab('right').id,
      destinationPaneId: 'left',
      destinationIndex: 1,
    })
    expect(listDir).toHaveBeenCalledTimes(2)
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
    expect(listDir).toHaveBeenCalledTimes(1)

    listDir.mockClear()
    await usePanesStore.getState().closeTabsBeside('left', kept, 'left')
    expect(useTabsStore.getState().panes.left.tabs.map((item) => item.id)).toEqual([locked, kept])
    expect(listDir).not.toHaveBeenCalled()
  })

  it('keeps locked paths fixed and forks different-path navigation into an unlocked tab', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    const lockedId = leftTabId()
    usePanesStore.getState().setTabLocked('left', lockedId, true)

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(useTabsStore.getState().panes.left.tabs).toHaveLength(1)

    await usePanesStore.getState().navigatePane('left', 'C:\\root\\Alpha')
    const tabs = useTabsStore.getState().panes.left.tabs
    expect(tabs).toHaveLength(2)
    expect(tabs[0]).toMatchObject({ id: lockedId, path: 'C:\\root', locked: true })
    expect(tabs[1]).toMatchObject({ path: 'C:\\root\\Alpha', locked: false })

    await usePanesStore.getState().closeTab('left', lockedId)
    expect(useTabsStore.getState().panes.left.tabs).toHaveLength(2)
  })

  it('forks locked back navigation before mutating the locked tab history', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\Alpha')
    const lockedId = leftTabId()
    usePanesStore.getState().setTabLocked('left', lockedId, true)

    await usePanesStore.getState().goBack('left')
    const tabs = useTabsStore.getState().panes.left.tabs
    expect(tabs[0]).toMatchObject({ id: lockedId, path: 'C:\\root\\Alpha', locked: true })
    expect(tabs[1]).toMatchObject({ path: 'C:\\root', locked: false })
  })

  it('bumps the focus request for the pane a new tab is opened into', async () => {
    expect(usePanesStore.getState().focusRequestId).toBe(0)
    expect(usePanesStore.getState().focusRequestPaneId).toBeNull()

    await usePanesStore.getState().openTabFromPath('right', 'C:\\root')
    expect(usePanesStore.getState().focusRequestId).toBe(1)
    expect(usePanesStore.getState().focusRequestPaneId).toBe('right')
    expect(usePanesStore.getState().activePaneId).toBe('right')

    await usePanesStore.getState().openTabFromPath('left', 'C:\\root\\Alpha')
    expect(usePanesStore.getState().focusRequestId).toBe(2)
    expect(usePanesStore.getState().focusRequestPaneId).toBe('left')
  })

  it('ignores a dir patch for a non-current path', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    const before = usePanesStore.getState().panes.left.entries
    applyLeftWatchPatch('C:\\elsewhere', {
      changed: [{ path: 'C:\\elsewhere\\x', entry: rootFolder('x') }],
      removed: [],
    })
    expect(usePanesStore.getState().panes.left.entries).toBe(before)
  })

  it('binary-inserts a new folder into its sorted slot without re-mapping untouched rows', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [
        rootFolder('Alpha'),
        rootFolder('Charlie'),
        rootFile('mango.txt'),
        rootFile('zebra.txt'),
      ],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    const before = usePanesStore.getState().panes.left.entries
    const alphaRef = before[0]

    applyLeftWatchPatch('C:\\root', {
      changed: [{ path: 'C:\\root\\Bravo', entry: rootFolder('Bravo') }],
      removed: [],
    })

    const after = usePanesStore.getState().panes.left.entries
    expect(after.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Bravo',
      'Charlie',
      'mango.txt',
      'zebra.txt',
    ])
    // Untouched rows keep their identity (no full-listing re-map/re-sort).
    expect(after[0]).toBe(alphaRef)
  })

  it('patches loaded tree children from accepted directory patches without refetching', () => {
    const listTreeChildren = vi.fn(treeResponder)
    ipc.override('list_tree_children', listTreeChildren)
    setPaneState('left', {
      path: 'C:\\root',
      entries: [rootFolder('Alpha'), rootFolder('Zulu')],
      focusedEntryId: 'Alpha',
    })
    usePanesStore.setState({
      treeNodes: {
        'C:\\root': treeNode('C:\\root', {
          children: ['C:\\root\\Alpha', 'C:\\root\\Zulu'],
          expanded: true,
          loaded: true,
        }),
        'C:\\root\\Alpha': treeNode('C:\\root\\Alpha'),
        'C:\\root\\Zulu': treeNode('C:\\root\\Zulu'),
      },
    })

    applyLeftWatchPatch('C:\\root', {
      changed: [{ path: 'C:\\root\\Bravo', entry: rootFolder('Bravo') }],
      removed: [],
    })

    expect(usePanesStore.getState().treeNodes['C:\\root'].children).toEqual([
      'C:\\root\\Alpha',
      'C:\\root\\Bravo',
      'C:\\root\\Zulu',
    ])
    expect(usePanesStore.getState().treeNodes['C:\\root\\Bravo']).toMatchObject({
      name: 'Bravo',
      parentPath: 'C:\\root',
      loaded: false,
    })
    expect(listTreeChildren).not.toHaveBeenCalled()
  })

  it('removes deleted tree children and their cached descendants from directory patches', () => {
    setPaneState('left', {
      path: 'C:\\root',
      entries: [rootFolder('Alpha')],
      focusedEntryId: 'Alpha',
    })
    usePanesStore.setState({
      treeNodes: {
        'C:\\root': treeNode('C:\\root', {
          children: ['C:\\root\\Alpha'],
          expanded: true,
          loaded: true,
        }),
        'C:\\root\\Alpha': treeNode('C:\\root\\Alpha', {
          children: ['C:\\root\\Alpha\\Nested'],
          expanded: true,
          loaded: true,
        }),
        'C:\\root\\Alpha\\Nested': treeNode('C:\\root\\Alpha\\Nested'),
      },
    })

    applyLeftWatchPatch('C:\\root', {
      changed: [],
      removed: ['C:\\root\\Alpha'],
    })

    expect(usePanesStore.getState().treeNodes['C:\\root'].children).toEqual([])
    expect(usePanesStore.getState().treeNodes['C:\\root\\Alpha']).toBeUndefined()
    expect(usePanesStore.getState().treeNodes['C:\\root\\Alpha\\Nested']).toBeUndefined()
  })

  it('keeps the tree cache untouched for file-only directory patches', () => {
    setPaneState('left', { path: 'C:\\root', entries: [] })
    usePanesStore.setState({
      treeNodes: { 'C:\\root': treeNode('C:\\root', { expanded: true, loaded: true }) },
    })
    const before = usePanesStore.getState().treeNodes

    applyLeftWatchPatch('C:\\root', {
      changed: [{ path: 'C:\\root\\note.txt', entry: rootFile('note.txt') }],
      removed: [],
    })

    expect(usePanesStore.getState().treeNodes).toBe(before)
  })

  it('inserts a new file after the folders and among the files', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [rootFolder('Alpha'), rootFile('mango.txt'), rootFile('zebra.txt')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    applyLeftWatchPatch('C:\\root', {
      changed: [{ path: 'C:\\root\\nova.txt', entry: rootFile('nova.txt') }],
      removed: [],
    })

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'mango.txt',
      'nova.txt',
      'zebra.txt',
    ])
  })

  it('applies a rename (remove old + insert new) at the renamed sorted position', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [rootFolder('Alpha'), rootFolder('Charlie'), rootFile('mango.txt')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    applyLeftWatchPatch('C:\\root', {
      changed: [{ path: 'C:\\root\\Delta', entry: rootFolder('Delta') }],
      removed: ['C:\\root\\Charlie'],
    })

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Delta',
      'mango.txt',
    ])
  })

  it('drops a changed entry that no longer matches the pane (now hidden)', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [rootFolder('Alpha'), rootFolder('Bravo'), rootFolder('Charlie')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    applyLeftWatchPatch('C:\\root', {
      changed: [{ path: 'C:\\root\\Bravo', entry: { ...rootFolder('Bravo'), isHidden: true } }],
      removed: [],
    })

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Charlie',
    ])
  })

  it('reorders a same-path modify under a non-name sort key (modified)', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [
        { ...rootFile('a.txt'), modifiedAt: '2024-01-03T00:00:00Z' },
        { ...rootFile('b.txt'), modifiedAt: '2024-01-02T00:00:00Z' },
        { ...rootFile('c.txt'), modifiedAt: '2024-01-01T00:00:00Z' },
      ],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    // Sort by modified: first click yields descending (newest first).
    await usePanesStore.getState().setSort('left', 'modified')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'a.txt',
      'b.txt',
      'c.txt',
    ])

    // c.txt becomes the newest -> it must move to the front.
    applyLeftWatchPatch('C:\\root', {
      changed: [
        {
          path: 'C:\\root\\c.txt',
          entry: { ...rootFile('c.txt'), modifiedAt: '2024-01-09T00:00:00Z' },
        },
      ],
      removed: [],
    })

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'c.txt',
      'a.txt',
      'b.txt',
    ])
  })

  it('records history and steps back and forward', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\child')
    expect(usePanesStore.getState().panes.left.history).toEqual(['C:\\root', 'C:\\root\\child'])
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(1)

    await usePanesStore.getState().goBack('left')
    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root')
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)

    await usePanesStore.getState().goForward('left')
    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root\\child')
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(1)
  })

  it('keeps scroll offsets for history navigation but clears fresh targets', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    usePanesStore.getState().setScrollPosition('left', 'C:\\root', 120)
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\child')
    usePanesStore.getState().setScrollPosition('left', 'C:\\root\\child', 240)

    await usePanesStore.getState().goBack('left')
    expect(usePanesStore.getState().panes.left.scrollPositions['C:\\root']).toBe(120)

    await usePanesStore.getState().goForward('left')
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(usePanesStore.getState().panes.left.scrollPositions['C:\\root']).toBeUndefined()
  })

  it('treats back at the start and forward at the end as no-ops', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    await usePanesStore.getState().goBack('left')
    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root')
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)

    await usePanesStore.getState().goForward('left')
    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root')
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)
  })

  it('truncates forward history when navigating after going back', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\child')
    await usePanesStore.getState().goBack('left')
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\other')

    expect(usePanesStore.getState().panes.left.history).toEqual(['C:\\root', 'C:\\root\\other'])
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(1)
  })

  it('does not grow history when navigating to the current path', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(usePanesStore.getState().panes.left.history).toEqual(['C:\\root'])
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)
  })

  it('resets pane history when a new tab is opened', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\child')
    await usePanesStore.getState().openTabFromPath('left', 'C:\\root\\Alpha')

    expect(usePanesStore.getState().panes.left.history).toEqual(['C:\\root\\Alpha'])
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)

    await usePanesStore.getState().goBack('left')
    expect(usePanesStore.getState().panes.left.path).toBe('C:\\root\\Alpha')
  })

  it('builds tree children and tolerates listing failures', async () => {
    await usePanesStore.getState().ensureTreeChildren('C:\\root')
    expect(usePanesStore.getState().treeNodes['C:\\root'].loaded).toBe(true)

    await usePanesStore.getState().ensureTreeChildren('C:\\fail')
    expect(usePanesStore.getState().treeNodes['C:\\fail'].loaded).toBe(true)
    expect(usePanesStore.getState().treeNodes['C:\\fail'].children).toEqual([])

    await usePanesStore.getState().toggleTreeNode('C:\\root')
    expect(usePanesStore.getState().treeNodes['C:\\root'].expanded).toBe(false)
  })

  it('corrects a stale path-derived node name once the real parent listing arrives', async () => {
    // Simulates a node created before its parent was ever listed (e.g. a pane
    // navigating straight to it), which previously stuck with its raw path as
    // the display name forever since the merge below never refreshed it.
    usePanesStore.setState((state) => ({
      treeNodes: {
        ...state.treeNodes,
        'C:\\Users\\Omega\\Downloads': treeNode('C:\\Users\\Omega\\Downloads', {
          name: 'C:\\Users\\Omega\\Downloads',
          parentPath: null,
        }),
      },
    }))

    ipc.override(
      'list_tree_children',
      (): ListTreeChildrenResponse => ({
        path: 'C:\\Users\\Omega',
        children: [
          { name: 'Downloads', path: 'C:\\Users\\Omega\\Downloads', expandability: 'nonEmpty' },
        ],
      }),
    )
    await usePanesStore.getState().ensureTreeChildren('C:\\Users\\Omega')

    expect(usePanesStore.getState().treeNodes['C:\\Users\\Omega\\Downloads']).toMatchObject({
      name: 'Downloads',
      parentPath: 'C:\\Users\\Omega',
    })
  })

  it('names a newly expanded leaf from its path when its parent has not been listed yet', async () => {
    await usePanesStore.getState().toggleTreeNode('C:\\Users\\Omega\\Downloads')
    expect(usePanesStore.getState().treeNodes['C:\\Users\\Omega\\Downloads'].name).toBe('Downloads')
  })

  it('reveals the active path by expanding its ancestor chain down to the leaf', async () => {
    initializeBothPanesAt('C:\\', [volumeInfo()])

    overrideTreeChildren({
      'C:\\': 'C:\\Users',
      'C:\\Users': 'C:\\Users\\Omega',
    })

    await usePanesStore.getState().revealPath('C:\\Users\\Omega')

    const nodes = usePanesStore.getState().treeNodes
    expect(nodes['C:\\'].expanded).toBe(true)
    expect(nodes['C:\\Users'].expanded).toBe(true)
    // The leaf is rendered but not force-expanded.
    expect(nodes['C:\\Users\\Omega']).toBeDefined()
  })

  it('reveals macOS network mount paths from the deepest mounted volume root', async () => {
    initializeBothPanesAt('/', [
      volumeInfo({ mountRoot: '/', label: 'Macintosh HD' }),
      volumeInfo({ mountRoot: '/Volumes/team', label: 'Team Share', isNetwork: true }),
    ])

    const listedPaths: string[] = []
    ipc.override(
      'list_tree_children',
      (payload: ListTreeChildrenRequest): ListTreeChildrenResponse => {
        listedPaths.push(payload.path)
        return {
          path: payload.path,
          children:
            payload.path === '/Volumes/team'
              ? [{ name: 'Project', path: '/Volumes/team/Project', expandability: 'empty' }]
              : [],
        }
      },
    )

    await usePanesStore.getState().revealPath('/Volumes/team/Project')

    const nodes = usePanesStore.getState().treeNodes
    expect(listedPaths).toEqual(['/Volumes/team'])
    expect(nodes['/'].expanded).toBe(false)
    expect(nodes['/Volumes']).toBeUndefined()
    expect(nodes['/Volumes/team'].parentPath).toBeNull()
    expect(nodes['/Volumes/team'].expanded).toBe(true)
    expect(nodes['/Volumes/team/Project']).toMatchObject({
      parentPath: '/Volumes/team',
      expanded: false,
    })
  })

  it('keeps mounted volume roots detached when listing their /Volumes parent', async () => {
    initializeBothPanesAt('/', [
      volumeInfo({ mountRoot: '/', label: 'Macintosh HD' }),
      volumeInfo({ mountRoot: '/Volumes/team', label: 'Team Share', isNetwork: true }),
    ])

    ipc.override(
      'list_tree_children',
      (payload: ListTreeChildrenRequest): ListTreeChildrenResponse => ({
        path: payload.path,
        children:
          payload.path === '/Volumes'
            ? [
                { name: 'team', path: '/Volumes/team', expandability: 'nonEmpty' },
                { name: 'local', path: '/Volumes/local', expandability: 'empty' },
              ]
            : [],
      }),
    )

    await usePanesStore.getState().ensureTreeChildren('/Volumes')

    const nodes = usePanesStore.getState().treeNodes
    expect(nodes['/Volumes'].children).toEqual(['/Volumes/team', '/Volumes/local'])
    expect(nodes['/Volumes/team']).toMatchObject({
      name: 'Team Share',
      parentPath: null,
    })
    expect(nodes['/Volumes/local']).toMatchObject({
      name: 'local',
      parentPath: '/Volumes',
    })
  })

  it('collapses unrelated branches when revealing a different path', async () => {
    initializeBothPanesAt('C:\\', [volumeInfo()])

    // Seed an expanded, unrelated branch that should collapse on reveal.
    usePanesStore.setState((state) => ({
      treeNodes: {
        ...state.treeNodes,
        'C:\\Other': treeNode('C:\\Other', { expanded: true, loaded: true }),
      },
    }))

    overrideTreeChildren({
      'C:\\': 'C:\\Users',
      'C:\\Users': 'C:\\Users\\Omega',
    })

    await usePanesStore.getState().revealPath('C:\\Users\\Omega')

    const nodes = usePanesStore.getState().treeNodes
    expect(nodes['C:\\Users'].expanded).toBe(true)
    expect(nodes['C:\\Other'].expanded).toBe(false)
  })

  it('keeps tree fold reveals for the revealed path and resets them on navigation', async () => {
    initializeBothPanesAt('C:\\', [volumeInfo()])
    overrideTreeChildren({})

    await usePanesStore.getState().revealPath('C:\\Users')
    const store = usePanesStore.getState()
    store.revealTreeSiblings('C:\\')
    store.revealTreeSiblings('C:\\')
    store.revealTreeHiddenLevels()
    expect(usePanesStore.getState().treeFold).toMatchObject({
      revealedSiblings: ['C:\\'],
      showHiddenLevels: true,
    })

    await usePanesStore.getState().revealPath('C:\\Users')
    expect(usePanesStore.getState().treeFold.revealedSiblings).toEqual(['C:\\'])

    await usePanesStore.getState().revealPath('C:\\Windows')
    expect(usePanesStore.getState().treeFold).toMatchObject({
      revealedSiblings: [],
      showHiddenLevels: false,
    })
  })

  it('ignores reveal for empty or out-of-volume paths', async () => {
    initializeBothPanesAt('C:\\', [volumeInfo()])

    await usePanesStore.getState().revealPath(null)
    await usePanesStore.getState().revealPath('D:\\outside')
    expect(usePanesStore.getState().treeNodes['D:\\outside']).toBeUndefined()
  })

  it('sorts tree roots by drive letter, formats labels, and keeps tree state in sync with volume changes', () => {
    usePanesStore.getState().initialize({
      session: {
        activePane: 'left',
        leftPath: 'C:\\root',
        rightPath: 'D:\\work',
      },
      showHiddenFiles: false,
      folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
      volumes: [
        volumeInfo({ mountRoot: '\\\\nas\\media', label: 'Media Share', isNetwork: true }),
        volumeInfo({ mountRoot: 'Z:\\', label: 'Share', isNetwork: true }),
        volumeInfo(),
        volumeInfo({ mountRoot: 'D:\\', label: '' }),
      ],
    })

    expect(usePanesStore.getState().treeRoots).toEqual(['\\\\nas\\media', 'C:\\', 'D:\\', 'Z:\\'])
    expect(usePanesStore.getState().treeNodes['C:\\'].name).toBe('Windows (C:)')
    expect(usePanesStore.getState().treeNodes['D:\\'].name).toBe('D:')
    expect(usePanesStore.getState().treeNodes['Z:\\'].name).toBe('Share (Z:)')
    expect(usePanesStore.getState().treeNodes['\\\\nas\\media'].name).toBe('Media Share')

    usePanesStore.setState((state) => ({
      treeNodes: {
        ...state.treeNodes,
        'C:\\': {
          ...state.treeNodes['C:\\'],
          expanded: true,
          loaded: true,
          children: ['C:\\root'],
        },
        'C:\\root': treeNode('C:\\root'),
      },
    }))

    usePanesStore
      .getState()
      .setVolumes([
        volumeInfo({ mountRoot: 'Y:\\', label: 'Archive', isNetwork: true }),
        volumeInfo(),
      ])

    expect(usePanesStore.getState().treeRoots).toEqual(['C:\\', 'Y:\\'])
    expect(usePanesStore.getState().treeNodes['C:\\'].expanded).toBe(true)
    expect(usePanesStore.getState().treeNodes['C:\\root']).toBeDefined()
    expect(usePanesStore.getState().treeNodes['Y:\\'].name).toBe('Archive (Y:)')
    expect(usePanesStore.getState().treeNodes['D:\\']).toBeUndefined()
  })

  it('requests all direct child directories on open when Everything is available', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      // Rust is the sort authority for list_dir, so the fixture returns
      // entries already in the order the backend would produce.
      entries: [
        folderAt('C:\\root\\Alpha'),
        folderAt('C:\\root\\Bravo'),
        folderAt('C:\\root\\Charlie'),
        fileAt('C:\\root\\notes.txt'),
      ],
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    expect(request).toHaveBeenCalledWith({
      paths: ['C:\\root\\Alpha', 'C:\\root\\Bravo', 'C:\\root\\Charlie'],
      mode: 'auto',
    })
  })

  it('does not eager-request sizes on open when Everything is unavailable', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE })

    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    expect(request).not.toHaveBeenCalled()
  })

  it('does not eager-request sizes when auto folder size is disabled, even with Everything available', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [folderAt('C:\\root\\Alpha'), folderAt('C:\\root\\Beta')],
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })
    useConfigStore.getState().hydrate({ ...useConfigStore.getState(), autoFolderSize: false })

    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    expect(request).not.toHaveBeenCalled()
  })

  it('suppresses duplicate eager requests while pending and after terminal size states', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [folderAt('C:\\root\\Alpha'), folderAt('C:\\root\\Beta')],
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(request).toHaveBeenCalledWith({
      paths: ['C:\\root\\Alpha', 'C:\\root\\Beta'],
      mode: 'auto',
    })

    request.mockClear()
    await usePanesStore.getState().reloadPane('left')
    expect(request).not.toHaveBeenCalled()

    usePanesStore.getState().applySizeStates([
      {
        path: 'C:\\root\\Alpha',
        state: 'ready',
        source: 'everything',
        sizeBytes: 12,
      },
      {
        path: 'C:\\root\\Beta',
        state: 'na',
        source: 'everything',
        sizeBytes: null,
      },
    ])

    request.mockClear()
    await usePanesStore.getState().reloadPane('left')
    expect(request).not.toHaveBeenCalled()
  })

  it('does not retry eager size requests after an error terminal state until explicit refresh', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [folderAt('C:\\root\\Alpha')],
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(request).toHaveBeenCalledWith({ paths: ['C:\\root\\Alpha'], mode: 'auto' })

    usePanesStore.getState().applySizeStates([
      {
        path: 'C:\\root\\Alpha',
        state: 'error',
        source: 'everything',
        sizeBytes: null,
      },
    ])

    request.mockClear()
    await usePanesStore.getState().reloadPane('left')
    expect(request).not.toHaveBeenCalled()
  })

  it('gates eager sizing on the per-pane 500-folder limit', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', (payload) => ({
      path: payload.path,
      entries: Array.from({ length: payload.path === 'C:\\many' ? 501 : 500 }, (_, index) =>
        folderAt(`${payload.path}\\dir-${index}`),
      ),
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    // Exactly 500 folders is still eagerly sized.
    await usePanesStore.getState().navigatePane('left', 'C:\\few')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith({
      paths: Array.from({ length: 500 }, (_, index) => `C:\\few\\dir-${index}`),
      mode: 'auto',
    })

    // 501 folders crosses the limit, so auto-sizing is suppressed for the pane.
    request.mockClear()
    await usePanesStore.getState().navigatePane('left', 'C:\\many')
    expect(request).not.toHaveBeenCalled()
  })

  it('cancels in-flight folder-size jobs for the folder it navigates away from', async () => {
    const cancel = vi.fn((payload: { paths: string[] }) => ({ cancelled: payload.paths.length }))
    ipc.override('cancel_sizes', cancel)
    ipc.override('request_folder_sizes', () => undefined)
    ipc.override(
      'list_dir',
      listingsByPath({ 'C:\\root': [folderAt('C:\\root\\Alpha'), folderAt('C:\\root\\Beta')] }),
    )
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    expect(usePanesStore.getState().pendingSizeRequests['C:\\root\\Alpha']).toBe(true)

    // Alpha is actively calculating; cancellation should drop its transient state.
    usePanesStore
      .getState()
      .applySizeStates([
        { path: 'C:\\root\\Alpha', state: 'calculating', source: 'everything', sizeBytes: null },
      ])

    await usePanesStore.getState().navigatePane('left', 'C:\\root\\child')

    expect(cancel).toHaveBeenCalledWith({ paths: ['C:\\root\\Alpha', 'C:\\root\\Beta'] })
    expect(usePanesStore.getState().pendingSizeRequests['C:\\root\\Alpha']).toBeFalsy()
    expect(usePanesStore.getState().pendingSizeRequests['C:\\root\\Beta']).toBeFalsy()
    expect(usePanesStore.getState().sizeStates['C:\\root\\Alpha']).toBeUndefined()
  })

  it('leaves size jobs running for a folder still shown in the other pane', async () => {
    const cancel = vi.fn((payload: { paths: string[] }) => ({ cancelled: payload.paths.length }))
    ipc.override('cancel_sizes', cancel)
    ipc.override('request_folder_sizes', () => undefined)
    ipc.override('list_dir', listingsByPath({ 'C:\\root': [folderAt('C:\\root\\Alpha')] }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    // Both panes land on C:\root, so Alpha is shared.
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().navigatePane('right', 'C:\\root')

    // Leaving C:\root in the left pane must not cancel Alpha — the right pane
    // still shows it.
    await usePanesStore.getState().navigatePane('left', 'C:\\root\\child')
    expect(cancel).not.toHaveBeenCalled()
  })

  it('toggles hidden files, syncing config and reloading both panes', async () => {
    const saveConfig = echoSavedConfig()
    const listDir = vi.fn(responder)
    ipc.override('list_dir', listDir)

    expect(usePanesStore.getState().showHiddenFiles).toBe(false)
    await usePanesStore.getState().setShowHiddenFiles(true)

    expect(usePanesStore.getState().showHiddenFiles).toBe(true)
    expect(saveConfig).toHaveBeenCalled()
    // Both panes reloaded with the new visibility flag.
    expect(listDir).toHaveBeenCalledWith(expect.objectContaining({ showHidden: true }))
    expect(listDir.mock.calls.length).toBeGreaterThanOrEqual(2)

    // Setting the same value again is a no-op (no extra reloads).
    listDir.mockClear()
    await usePanesStore.getState().setShowHiddenFiles(true)
    expect(listDir).not.toHaveBeenCalled()
  })

  it('computes parent paths, preserving Windows drive roots', () => {
    expect(getParentPath('C:\\Users\\Omega')).toBe('C:\\Users')
    expect(getParentPath('C:\\Users')).toBe('C:\\')
    expect(getParentPath('C:\\')).toBeNull()
    expect(getParentPath('C:')).toBeNull()
    expect(getParentPath('\\\\nas')).toBeNull()
    expect(getParentPath('\\\\nas\\media')).toBeNull()
    expect(getParentPath('\\\\nas\\media\\shows')).toBe('\\\\nas\\media')
    expect(getParentPath('\\\\?\\UNC\\nas\\media')).toBeNull()
    expect(getParentPath('\\\\?\\UNC\\nas\\media\\shows')).toBe('\\\\nas\\media')
    expect(getParentPath('/home/omega')).toBe('/home')
    expect(getParentPath('/home')).toBe('/')
    expect(getParentPath('/')).toBeNull()
    expect(getParentPath('')).toBeNull()
  })

  it('persists the session on a delay', async () => {
    await withFakeTimers(async () => {
      const save = echoSavedSession()
      schedulePersistSession('left')
      await vi.advanceTimersByTimeAsync(250)
      expect(save).toHaveBeenCalledOnce()
    })
  })
})

describe('panes-store icons', () => {
  it('patches an entry with the resolved icon and clears the pending request', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [fileAt('C:\\root\\installer.exe')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    usePanesStore.setState({
      pendingIconRequests: { 'C:\\root\\installer.exe': true },
    })

    usePanesStore.getState().applyIconStates([
      {
        path: 'C:\\root\\installer.exe',
        iconDataUrl: ICON_DATA_URL,
      },
    ])

    const entry = usePanesStore
      .getState()
      .panes.left.entries.find((item) => item.path === 'C:\\root\\installer.exe')
    expect(entry?.iconDataUrl).toBe(ICON_DATA_URL)
    expect(usePanesStore.getState().pendingIconRequests['C:\\root\\installer.exe']).toBeUndefined()
  })

  it('hydrates a later pane from the resolved icon cache for the same path', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_icons', request)
    ipc.override('list_dir', (payload) => ({
      path: payload.path,
      entries: [fileAt(`${payload.path}\\installer.exe`)],
    }))

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    usePanesStore.getState().applyIconStates([
      {
        path: 'C:\\root\\installer.exe',
        iconDataUrl: ICON_DATA_URL,
      },
    ])

    await usePanesStore.getState().navigatePane('right', 'C:\\root')

    const rightEntry = usePanesStore
      .getState()
      .panes.right.entries.find((item) => item.path === 'C:\\root\\installer.exe')
    expect(rightEntry?.iconDataUrl).toBe(ICON_DATA_URL)

    await usePanesStore.getState().requestVisibleIcons('right', ['C:\\root\\installer.exe'])
    expect(request).not.toHaveBeenCalled()
  })

  it('requests icons only for visible, iconless files and dedupes pending requests', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_icons', request)
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [
        folderAt('C:\\root\\Alpha'),
        fileAt('C:\\root\\installer.exe'),
        fileAt('C:\\root\\readme.txt'),
      ],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    await usePanesStore
      .getState()
      .requestVisibleIcons('left', [
        'C:\\root\\Alpha',
        'C:\\root\\installer.exe',
        'C:\\root\\readme.txt',
      ])

    expect(request).toHaveBeenCalledWith({
      paths: ['C:\\root\\installer.exe', 'C:\\root\\readme.txt'],
    })

    request.mockClear()
    await usePanesStore
      .getState()
      .requestVisibleIcons('left', ['C:\\root\\installer.exe', 'C:\\root\\readme.txt'])
    expect(request).not.toHaveBeenCalled()
  })

  it('does not re-request an icon once resolved', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_icons', request)
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [fileAt('C:\\root\\installer.exe')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    usePanesStore.getState().applyIconStates([
      {
        path: 'C:\\root\\installer.exe',
        iconDataUrl: ICON_DATA_URL,
      },
    ])

    await usePanesStore.getState().requestVisibleIcons('left', ['C:\\root\\installer.exe'])
    expect(request).not.toHaveBeenCalled()
  })

  it('never re-requests a file that resolves to no icon, even repeatedly (regression: infinite request loop)', async () => {
    // Most files never get a native icon (non-Windows, or a Windows
    // extension outside the allowlist), so `iconDataUrl` stays null forever.
    // Treating "still null" as "still needs a request" caused an endless
    // request_icons loop for entire folders like Downloads.
    const request = vi.fn(() => undefined)
    ipc.override('request_icons', request)
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [fileAt('C:\\root\\readme.txt')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    await usePanesStore.getState().requestVisibleIcons('left', ['C:\\root\\readme.txt'])
    expect(request).toHaveBeenCalledTimes(1)

    usePanesStore.getState().applyIconStates([
      {
        path: 'C:\\root\\readme.txt',
        iconDataUrl: null,
      },
    ])
    expect(
      usePanesStore
        .getState()
        .panes.left.entries.find((entry) => entry.path === 'C:\\root\\readme.txt')?.iconDataUrl,
    ).toBeNull()

    // Simulate the effect re-firing (e.g. because the entries array reference
    // changed) any number of times: the path must stay resolved.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await usePanesStore.getState().requestVisibleIcons('left', ['C:\\root\\readme.txt'])
    }
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('applyIconStates is a no-op for an empty batch', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [fileAt('C:\\root\\a.exe')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    const panesBefore = usePanesStore.getState().panes
    const resolvedIconPathsBefore = usePanesStore.getState().resolvedIconPaths
    usePanesStore.getState().applyIconStates([])

    expect(usePanesStore.getState().panes).toBe(panesBefore)
    expect(usePanesStore.getState().resolvedIconPaths).toBe(resolvedIconPathsBefore)
  })

  it('applyIconStates batches an entire buffered burst into one panes update, patching every matched entry', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [fileAt('C:\\root\\a.exe'), fileAt('C:\\root\\b.exe')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    usePanesStore.getState().applyIconStates([
      { path: 'C:\\root\\a.exe', iconDataUrl: 'data:image/png;base64,aaa' },
      { path: 'C:\\root\\b.exe', iconDataUrl: 'data:image/png;base64,bbb' },
    ])

    const entries = usePanesStore.getState().panes.left.entries
    expect(entries.find((entry) => entry.path === 'C:\\root\\a.exe')?.iconDataUrl).toBe(
      'data:image/png;base64,aaa',
    )
    expect(entries.find((entry) => entry.path === 'C:\\root\\b.exe')?.iconDataUrl).toBe(
      'data:image/png;base64,bbb',
    )
  })

  it('applyIconStates skips a matched entry whose icon is already identical, still updating an unrelated matched entry', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [fileAt('C:\\root\\a.exe'), fileAt('C:\\root\\b.exe')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    usePanesStore
      .getState()
      .applyIconStates([{ path: 'C:\\root\\a.exe', iconDataUrl: 'data:image/png;base64,aaa' }])
    const entriesAfterFirst = usePanesStore.getState().panes.left.entries

    // Re-sending the identical icon for `a.exe` alongside a genuinely new
    // icon for `b.exe` must still patch `b.exe` while leaving `a.exe`'s
    // entry object untouched (exercises the per-event no-op continue).
    usePanesStore.getState().applyIconStates([
      { path: 'C:\\root\\a.exe', iconDataUrl: 'data:image/png;base64,aaa' },
      { path: 'C:\\root\\b.exe', iconDataUrl: 'data:image/png;base64,bbb' },
    ])

    const entriesAfterSecond = usePanesStore.getState().panes.left.entries
    expect(entriesAfterSecond.find((entry) => entry.path === 'C:\\root\\a.exe')).toBe(
      entriesAfterFirst.find((entry) => entry.path === 'C:\\root\\a.exe'),
    )
    expect(entriesAfterSecond.find((entry) => entry.path === 'C:\\root\\b.exe')?.iconDataUrl).toBe(
      'data:image/png;base64,bbb',
    )
  })

  it('applyIconStates leaves the panes reference untouched when no buffered path matches any entry (FR7)', async () => {
    ipc.override('list_dir', () => ({
      path: 'C:\\root',
      entries: [fileAt('C:\\root\\a.exe')],
    }))
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    const panesBefore = usePanesStore.getState().panes

    usePanesStore
      .getState()
      .applyIconStates([
        { path: 'C:\\root\\does-not-exist.exe', iconDataUrl: 'data:image/png;base64,zzz' },
      ])

    expect(usePanesStore.getState().panes).toBe(panesBefore)
    // Still recorded in the resolved-icon cache so this path is never re-requested.
    expect(usePanesStore.getState().resolvedIconPaths['C:\\root\\does-not-exist.exe']).toBe(
      'data:image/png;base64,zzz',
    )
  })
})

describe('panes-store v2 directory sessions', () => {
  it('shows entries once the session begins', async () => {
    ipc.override(
      'begin_directory_session',
      sessionResponder({
        entries: [rootFolder('Alpha'), rootFolder('Bravo'), rootFolder('Charlie')],
        sessionId: 7,
      }),
    )

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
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

    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    const entries = usePanesStore.getState().panes.left.entries
    expect(entries).toHaveLength(totalRows)
    expect(entries.slice(0, 3).map((entry) => entry.name)).toEqual([
      'Page0-0',
      'Page0-1',
      'Page0-2',
    ])
    expect(entries.slice(-2).map((entry) => entry.name)).toEqual(['Page1-Alpha', 'Page1-Bravo'])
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

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    usePanesStore.getState().applySessionPatch({
      mode: 'replaceView',
      paneId: 'left',
      tabId: leftTabId(),
      path: 'C:\\root',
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
    void usePanesStore.getState().navigatePane('left', 'C:\\root')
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

    void usePanesStore.getState().navigatePane('left', 'C:\\root')
    await vi.waitFor(() => expect(sortActiveItems).toHaveBeenCalledOnce())

    const requestId = await vi.waitFor(() => {
      const currentRequestId = usePanesStore.getState().panes.left.listRequestId
      expect(currentRequestId).toBeGreaterThan(0)
      return currentRequestId
    })
    pendingSort.resolve({
      kind: 'ready',
      context: { paneId: 'left', tabId: leftTabId(), requestId: requestId, path: 'C:\\root' },
      path: 'C:\\root',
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

    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    const tabId = leftTabId()
    const requestId = usePanesStore.getState().panes.left.listRequestId

    await vi.waitFor(() => {
      expect(setTabWatch).toHaveBeenCalledWith(
        expect.objectContaining({
          target: expect.objectContaining({ path: 'C:\\root' }),
          seedReference: { tabId: tabId, requestId: requestId, path: 'C:\\root' },
        }),
      )
      expect(requestFolderSizes).toHaveBeenCalledWith({
        paths: ['C:\\root\\Alpha', 'C:\\root\\Bravo'],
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

    await usePanesStore.getState().navigatePane('left', 'C:\\root')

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

    const firstNavigation = usePanesStore.getState().navigatePane('left', 'C:\\root')
    await Promise.resolve()
    await usePanesStore.getState().navigatePane('left', 'C:\\other')
    staleBegin.resolve(
      beginSessionResponse({
        tabId: leftTabId(),
        path: 'C:\\root',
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

    const firstNavigation = usePanesStore.getState().navigatePane('left', 'C:\\root')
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

describe('panes-store passive item counts', () => {
  it('requests only visible unknown-count directories within the bounded cap', async () => {
    const requestVisibleItemCounts = spyOnCommand('request_visible_item_counts')
    await usePanesStore.getState().navigatePane('left', 'C:\\root')

    setPaneState('left', {
      entries: [
        ...Array.from({ length: 205 }, (_, index) => directoryEntry(`C:\\root\\Dir${index}`)),
        fileAt('C:\\root\\readme.txt'),
        directoryEntry('C:\\root\\Known', { itemCount: 4 }),
      ],
    })

    await usePanesStore
      .getState()
      .requestVisibleItemCounts('left', { startIndex: 0, endIndex: 204, viewportCount: 204 })
    await usePanesStore
      .getState()
      .requestVisibleItemCounts('left', { startIndex: 0, endIndex: 204, viewportCount: 204 })

    expect(requestVisibleItemCounts).toHaveBeenCalledOnce()
    expect(requestVisibleItemCounts).toHaveBeenCalledWith({
      context: expect.objectContaining({
        paneId: 'left',
        tabId: expect.any(String),
        requestId: expect.any(Number),
        path: 'C:\\root',
      }),
      paths: Array.from({ length: 200 }, (_, index) => `C:\\root\\Dir${index}`),
    })
  })

  it('applies current item-count events without reordering rows or changing focus', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    setPaneState('left', {
      entries: [
        directoryEntry('C:\\root\\Zulu'),
        directoryEntry('C:\\root\\Alpha'),
        fileAt('C:\\root\\file.txt'),
      ],
      focusedEntryId: 'C:\\root\\Alpha',
    })

    const beforeOrder = usePanesStore.getState().panes.left.entries.map((entry) => entry.name)
    const { listRequestId, path } = usePanesStore.getState().panes.left
    const tabId = leftTabId()
    usePanesStore.getState().applyItemCountEvents([
      {
        context: { paneId: 'left', tabId: tabId, requestId: listRequestId, path: path },
        results: [
          { path: 'C:\\root\\Alpha', itemCount: 2 },
          { path: 'C:\\root\\Zulu', itemCount: 7 },
        ],
        done: true,
      },
    ])

    const pane = usePanesStore.getState().panes.left
    expect(pane.entries.map((entry) => entry.name)).toEqual(beforeOrder)
    expect(pane.entries.find((entry) => entry.path === 'C:\\root\\Alpha')?.itemCount).toBe(2)
    expect(pane.entries.find((entry) => entry.path === 'C:\\root\\Zulu')?.itemCount).toBe(7)
    expect(pane.focusedEntryId).toBe('C:\\root\\Alpha')
  })

  it('re-arms passive counts after a watcher patch invalidates a known directory count', async () => {
    const requestVisibleItemCounts = spyOnCommand('request_visible_item_counts')
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    setPaneState('left', {
      entries: [directoryEntry('C:\\root\\Alpha')],
    })

    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(0, 0))
    const pane = usePanesStore.getState().panes.left
    const tabId = leftTabId()
    usePanesStore.getState().applyItemCountEvents([
      {
        context: { paneId: 'left', tabId: tabId, requestId: pane.listRequestId, path: pane.path },
        results: [{ path: 'C:\\root\\Alpha', itemCount: 2 }],
        done: true,
      },
    ])
    usePanesStore.getState().applyDirPatch({
      tabId: tabId,
      path: 'C:\\root',
      reason: 'watch',
      changed: [{ path: 'C:\\root\\Alpha', entry: directoryEntry('C:\\root\\Alpha') }],
      removed: [],
    })

    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(0, 0))
    expect(requestVisibleItemCounts).toHaveBeenCalledTimes(2)
  })

  it('retries a cancelled passive path after fast viewport supersession', async () => {
    const requestVisibleItemCounts = spyOnCommand('request_visible_item_counts')
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    setPaneState('left', {
      entries: [directoryEntry('C:\\root\\Alpha'), directoryEntry('C:\\root\\Bravo')],
    })

    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(0, 0))
    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(1, 1))
    await usePanesStore.getState().requestVisibleItemCounts('left', visibleRows(0, 0))

    expect(requestVisibleItemCounts).toHaveBeenCalledTimes(3)
    const requestedPaths = requestVisibleItemCounts.mock.calls.map(([request]) => request.paths)
    expect(requestedPaths).toEqual([['C:\\root\\Alpha'], ['C:\\root\\Bravo'], ['C:\\root\\Alpha']])
  })

  it('does not request passive counts while an explicit Items sort is counting', async () => {
    const requestVisibleItemCounts = spyOnCommand('request_visible_item_counts')
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    setPaneState('left', {
      itemsSortStatus: 'counting',
      entries: [directoryEntry('C:\\root\\Alpha')],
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
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    setPaneState('left', {
      entries: [directoryEntry('C:\\root\\Alpha')],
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
        results: [{ path: 'C:\\root\\Alpha', itemCount: 1 }],
        done: true,
      },
      {
        context: {
          paneId: 'left',
          tabId: 'left-tab-stale',
          requestId: pane.listRequestId,
          path: pane.path,
        },
        results: [{ path: 'C:\\root\\Alpha', itemCount: 2 }],
        done: true,
      },
      {
        context: {
          paneId: 'left',
          tabId: currentTabId,
          requestId: pane.listRequestId,
          path: 'C:\\other',
        },
        results: [{ path: 'C:\\root\\Alpha', itemCount: 3 }],
        done: true,
      },
    ])

    expect(usePanesStore.getState().panes.left.entries[0].itemCount).toBeNull()
  })
})

describe('panes-store active items sort', () => {
  it('counts then applies the final backend items order without progressive reordering', async () => {
    const sortActiveItems = vi.fn(() => ({
      kind: 'ready' as const,
      context: {
        paneId: 'left',
        tabId: leftTabId(),
        requestId: usePanesStore.getState().panes.left.listRequestId,
        path: 'C:\\root',
      },
      path: 'C:\\root',
      entries: [
        directoryEntry('C:\\root\\Zulu', { itemCount: 7 }),
        directoryEntry('C:\\root\\Alpha', { itemCount: 2 }),
        fileAt('C:\\root\\file.txt'),
      ],
    }))
    ipc.override('sort_active_items', sortActiveItems)
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    setPaneState('left', {
      entries: [
        directoryEntry('C:\\root\\Alpha'),
        directoryEntry('C:\\root\\Zulu'),
        fileAt('C:\\root\\file.txt'),
      ],
      focusedEntryId: 'C:\\root\\Alpha',
    })

    await usePanesStore.getState().setSort('left', 'items')

    const pane = usePanesStore.getState().panes.left
    expect(sortActiveItems).toHaveBeenCalledOnce()
    expect(pane.entries.map((entry) => entry.name)).toEqual(['Zulu', 'Alpha', 'file.txt'])
    expect(pane.focusedEntryId).toBe('C:\\root\\Alpha')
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
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    setPaneState('left', {
      entries: [directoryEntry('C:\\root\\Alpha')],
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
        path: 'C:\\root',
      },
      path: 'C:\\root',
      entries: [directoryEntry('C:\\root\\Zulu', { itemCount: 9 })],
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
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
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
      entries: [directoryEntry('C:\\root\\Newest', { itemCount: 2 })],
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
        path: 'C:\\root',
      },
      path: 'C:\\root',
      entries: [
        directoryEntry('C:\\root\\Newer', { itemCount: 11 }),
        directoryEntry('C:\\root\\Older', { itemCount: 3 }),
      ],
    }))
    ipc.override('sort_active_items', sortActiveItems)
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    await usePanesStore.getState().setSort('left', 'items')
    sortActiveItems.mockClear()

    await usePanesStore.getState().reloadPane('left')
    expect(sortActiveItems).toHaveBeenCalledTimes(1)

    applyLeftWatchPatch('C:\\root', {
      changed: [{ path: 'C:\\root\\Draft', entry: directoryEntry('C:\\root\\Draft') }],
      removed: [],
    })
    await Promise.resolve()
    expect(sortActiveItems).toHaveBeenCalledTimes(2)
    expect(usePanesStore.getState().panes.left.itemsSortStatus).toBe('counting')
  })

  it('uses the active items sort path for filter settles and preserves order on failures', async () => {
    const sortActiveItems = vi.fn(() => {
      throw new Error('count failed')
    })
    ipc.override('sort_active_items', sortActiveItems)
    await withFakeTimers(async () => {
      await usePanesStore.getState().navigatePane('left', 'C:\\root')
      setPaneState('left', {
        sortKey: 'items',
        sortDirection: 'desc',
        itemsSortStatus: 'idle',
        entries: [directoryEntry('C:\\root\\Alpha'), directoryEntry('C:\\root\\Zulu')],
      })

      usePanesStore.getState().setFilterDraft('left', 'Al')
      await vi.advanceTimersByTimeAsync(250)

      const pane = usePanesStore.getState().panes.left
      expect(sortActiveItems).toHaveBeenCalled()
      expect(pane.entries.map((entry) => entry.name)).toEqual(['Alpha', 'Beta'])
      expect(pane.itemsSortStatus).toBe('failed')
      expect(pane.error).toBe('count failed')
    })
  })
})

describe('panes-store search reveals and recent folders', () => {
  const library = (payload: ListDirRequest): ListDirResponse => ({
    path: payload.path,
    entries: [folderAt(`${payload.path}\\Sub`), fileAt(`${payload.path}\\report.docx`)],
  })

  beforeEach(() => {
    ipc.override('list_dir', library)
    useRecentFoldersStore.getState().hydrate([])
  })

  it('selects and reveals a file once its folder lists', async () => {
    await usePanesStore
      .getState()
      .navigatePane('left', 'C:\\work', { revealPath: 'C:\\work\\report.docx' })
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('C:\\work\\report.docx')
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([
      'C:\\work\\report.docx',
    ])
    expect(usePanesStore.getState().revealScrollRequests.left).toBeGreaterThan(0)
  })

  it('carries the reveal through a locked tab and into a new tab', async () => {
    await usePanesStore.getState().navigatePane('left', 'C:\\root')
    const lockedId = leftTabId()
    usePanesStore.getState().setTabLocked('left', lockedId, true)
    await usePanesStore
      .getState()
      .navigatePane('left', 'C:\\work', { revealPath: 'C:\\work\\report.docx' })
    expect(useTabsStore.getState().panes.left.tabs).toHaveLength(2)
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([
      'C:\\work\\report.docx',
    ])

    await usePanesStore
      .getState()
      .openTabFromPath('right', 'D:\\docs', { revealPath: 'D:\\docs\\Sub' })
    expect(usePanesStore.getState().panes.right.focusedEntryId).toBe('D:\\docs\\Sub')
    const revealed = usePanesStore.getState().revealScrollRequests.right
    await usePanesStore.getState().openTabFromPath('right', 'D:\\other')
    expect(usePanesStore.getState().revealScrollRequests.right).toBe(revealed)
  })

  it('records visited folders and persists them with the session', async () => {
    await withFakeTimers(async () => {
      const saveSession = echoSavedSession()
      await usePanesStore.getState().navigatePane('left', 'C:\\one')
      await usePanesStore.getState().navigatePane('left', 'C:\\two')
      await vi.advanceTimersByTimeAsync(250)
      expect(useRecentFoldersStore.getState().folders).toEqual(['C:\\two', 'C:\\one'])
      expect(saveSession).toHaveBeenLastCalledWith({
        session: expect.objectContaining({ recentFolders: ['C:\\two', 'C:\\one'] }),
      })
    })
  })

  it('restores recent folders from the saved session', () => {
    usePanesStore.getState().initialize({
      session: {
        activePane: 'left',
        leftPath: 'C:\\one',
        rightPath: 'C:\\two',
        recentFolders: ['C:\\two', 'C:\\one'],
      },
      showHiddenFiles: false,
      folderSizeIndexStatus: EVERYTHING_INDEX_READY,
      volumes: [],
    })
    expect(useRecentFoldersStore.getState().folders).toEqual(['C:\\two', 'C:\\one'])
    usePanesStore.getState().initialize({
      session: { activePane: 'left', leftPath: 'C:\\one', rightPath: 'C:\\two' },
      showHiddenFiles: false,
      folderSizeIndexStatus: EVERYTHING_INDEX_READY,
      volumes: [],
    })
    expect(useRecentFoldersStore.getState().folders).toEqual([])
  })
})
