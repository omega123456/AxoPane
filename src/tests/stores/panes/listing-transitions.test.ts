import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TAB_VIEW,
  directoryListingResolved,
  findRevealEntry,
  focusRequested,
  initializedPanes,
  listingFailed,
  listingStarted,
  listingViewOf,
  matchesListingView,
  navigatedPanes,
  paneResetForTab,
  revealTargetAfterNavigation,
  tabViewOf,
  trashListingResolved,
  withAppliedFilter,
  withClearedFilter,
  withFilterDraft,
  withFilterTimer,
  withFocusedEntry,
  withHistoryIndex,
  withScrollPosition,
} from '@/stores/panes/listing-transitions'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import {
  EVERYTHING_INDEX_READY,
  EVERYTHING_INDEX_UNAVAILABLE,
} from '@/tests/utils/index-status-fixtures'
import { panesData, panesDataWithLeft } from './pane-fixtures'

const NO_SELECTION = { focusedId: null, selectedIds: [] }

const SORTED_ROOT_ENTRIES = [directoryEntry('/root/a'), directoryEntry('/root/b')]
const BASE_ROOT_LISTING = {
  paneId: 'left' as const,
  path: '/root',
  sortedEntries: SORTED_ROOT_ENTRIES,
  selection: NO_SELECTION,
}

describe('listing transitions', () => {
  it('initializes both panes from their active tabs and keeps a newer index status', () => {
    const newerStatus = EVERYTHING_INDEX_READY
    const next = initializedPanes(panesData({ folderSizeIndexStatus: newerStatus }), {
      activePaneId: 'right',
      showHiddenFiles: true,
      folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
      volumes: [],
      leftTab: { path: '/l', ...DEFAULT_TAB_VIEW },
      rightTab: { path: '/r', sortKey: 'size', sortDirection: 'desc', filter: 'x' },
      treeRoots: ['/'],
      treeNodes: {},
    })
    expect(next.folderSizeIndexStatus).toBe(newerStatus)
    expect(next.panes?.right).toMatchObject({ path: '/r', filterApplied: 'x', history: ['/r'] })
    expect(next.panes?.left.historyIndex).toBe(0)
  })

  it('compares listing views and maps panes to tab views', () => {
    const state = panesDataWithLeft({ path: '/root', filterApplied: 'f' })
    const view = listingViewOf(state.panes.left)
    expect(matchesListingView(state.panes.left, view)).toBe(true)
    expect(matchesListingView({ ...state.panes.left, sortKey: 'size' }, view)).toBe(false)
    expect(tabViewOf(state.panes.left)).toEqual({ ...DEFAULT_TAB_VIEW, path: '/root', filter: 'f' })
  })

  it('reveals the folder navigated up from unless an explicit target is given', () => {
    expect(revealTargetAfterNavigation('/root/child', '/root', undefined)).toBe('/root/child')
    expect(revealTargetAfterNavigation('/root', '/other', undefined)).toBeUndefined()
    expect(revealTargetAfterNavigation('/root', '/other', '/other/hit')).toBe('/other/hit')
    const entries = [fileEntry('/root/a')]
    expect(findRevealEntry(entries, '/root/a')).toBe(entries[0])
    expect(findRevealEntry(entries, undefined)).toBeUndefined()
  })

  it('starts and fails a listing', () => {
    const initialGeneration = 2
    const nextGeneration = 3
    const started = listingStarted(
      panesDataWithLeft({ listingGeneration: initialGeneration }),
      'left',
    )
    expect(started.panes.left).toMatchObject({
      loading: true,
      listingGeneration: nextGeneration,
      listRequestId: 0,
    })

    const state = panesDataWithLeft({ focusedEntryId: '/root/b', historyIndex: -1 })
    const nonErrorFailure = 42
    expect(listingFailed(state, 'left', new Error('nope')).panes.left.error).toBe('nope')
    expect(listingFailed(state, 'left', nonErrorFailure).panes.left.error).toBe(
      'Failed to load directory',
    )
  })

  it('resolves a directory listing and applies reveal scroll requests', () => {
    const firstRequestId = 5
    const secondRequestId = 6
    const revealScrollId = 3
    const state = panesDataWithLeft(
      { focusedEntryId: '/root/b', historyIndex: -1 },
      { passiveItemCountRequests: { 'left::t::1::/x': true } },
    )
    const resolved = directoryListingResolved(state, {
      ...BASE_ROOT_LISTING,
      requestId: firstRequestId,
      revealEntry: undefined,
      revealScrollRequestId: 0,
    })
    expect(resolved.panes?.left).toMatchObject({
      focusedEntryId: '/root/b',
      listRequestId: firstRequestId,
      history: ['/root'],
      listingComplete: true,
    })
    expect(resolved.passiveItemCountRequests).toEqual({})
    expect(resolved.revealScrollRequests).toBe(state.revealScrollRequests)
    expect(resolved.treeNodes).toBeUndefined()

    const revealed = directoryListingResolved(state, {
      ...BASE_ROOT_LISTING,
      requestId: secondRequestId,
      revealEntry: SORTED_ROOT_ENTRIES[0],
      revealScrollRequestId: revealScrollId,
    })
    expect(revealed.panes?.left.focusedEntryId).toBe('/root/a')
    expect(revealed.revealScrollRequests).toEqual({ left: revealScrollId })
  })

  it('reconciles stale tree nodes on listing resolution and resolves trash listings', () => {
    const refreshRequestId = 7
    const staleTree = panesDataWithLeft(
      {},
      {
        treeNodes: {
          '/root': {
            id: '/root',
            name: 'root',
            path: '/root',
            parentPath: null,
            children: ['/root/a', '/root/deleted-outside-app'],
            expanded: true,
            loaded: true,
          },
        },
      },
    )
    const refreshed = directoryListingResolved(staleTree, {
      ...BASE_ROOT_LISTING,
      requestId: refreshRequestId,
      revealEntry: undefined,
      revealScrollRequestId: 0,
    })
    expect(refreshed.treeNodes?.['/root'].children).toEqual(['/root/a', '/root/b'])

    const trash = trashListingResolved(
      panesDataWithLeft({ historyIndex: 1, history: ['/a', '/b'] }),
      {
        ...BASE_ROOT_LISTING,
        selection: { focusedId: 'missing', selectedIds: ['/root/b'] },
      },
    )
    expect(trash.panes.left).toMatchObject({ focusedEntryId: '/root/b', historyIndex: 1 })
  })

  it('pushes history and resets the filter on a fresh navigation only', () => {
    const state = panesDataWithLeft({
      path: '/a',
      history: ['/a', '/b'],
      historyIndex: 0,
      filterApplied: 'x',
      scrollPositions: { '/c': 10, '/a': 5 },
    })
    const fresh = navigatedPanes(state, 'left', { path: '/c', viaHistory: false })
    expect(fresh.panes?.left).toMatchObject({
      path: '/c',
      history: ['/a', '/c'],
      historyIndex: 1,
      filterApplied: '',
      scrollPositions: { '/a': 5 },
    })
    expect(fresh.filterTimers).toEqual({ left: undefined })
    expect(
      navigatedPanes(state, 'left', { path: '/a', viaHistory: false }).panes?.left.history,
    ).toEqual(['/a'])

    const viaHistory = navigatedPanes(state, 'left', { path: '/b', viaHistory: true })
    expect(viaHistory.panes?.left).toMatchObject({ path: '/b', filterApplied: 'x' })
    expect(viaHistory.filterTimers).toBeUndefined()
    expect(withHistoryIndex(state, 'left', 1).panes.left.historyIndex).toBe(1)
  })

  it('resets a pane for a newly active tab and requests focus', () => {
    const state = panesDataWithLeft(
      { entries: [fileEntry('/x')], history: ['/x'], historyIndex: 0 },
      { passiveItemCountRequests: { 'left::t::1::/x': true }, focusRequestId: 4 },
    )
    const reset = paneResetForTab(state, 'left', { path: '/tab', ...DEFAULT_TAB_VIEW, filter: 'q' })
    expect(reset.panes.left).toMatchObject({
      path: '/tab',
      entries: [],
      filterApplied: 'q',
      historyIndex: -1,
    })
    expect(reset.passiveItemCountRequests).toEqual({})
    expect(focusRequested(state, 'right')).toEqual({
      activePaneId: 'right',
      focusRequestId: 5,
      focusRequestPaneId: 'right',
    })
  })

  it('drafts, applies and clears filters, recounting items sorts', () => {
    const state = panesDataWithLeft({ sortKey: 'items', itemsSortStatus: 'complete' })
    expect(withFilterDraft(state, 'left', 'ab').panes.left).toMatchObject({
      filterDraft: 'ab',
      typing: true,
    })
    expect(withAppliedFilter(state, 'left', 'ab').panes.left).toMatchObject({
      filterApplied: 'ab',
      itemsSortStatus: 'counting',
    })
    const named = panesDataWithLeft({ itemsSortStatus: 'complete', filterDraft: 'x' })
    const cleared = withClearedFilter({ ...named, filterTimers: { left: 3 } }, 'left')
    expect(cleared.panes.left).toMatchObject({ filterDraft: '', itemsSortStatus: 'complete' })
    expect(cleared.filterTimers).toEqual({ left: undefined })
    const filterTimerId = 9
    expect(withFilterTimer(named, 'right', filterTimerId).filterTimers).toEqual({
      right: filterTimerId,
    })
  })

  it('records focus and scroll positions per pane', () => {
    const state = panesData()
    expect(withFocusedEntry(state, 'left', 'id').panes.left.focusedEntryId).toBe('id')
    expect(
      withScrollPosition(state, 'left', { path: '/a', scrollTop: 40 }).panes.left.scrollPositions,
    ).toEqual({
      '/a': 40,
    })
  })
})
