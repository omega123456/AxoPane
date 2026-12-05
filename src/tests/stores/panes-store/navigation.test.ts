import { beforeEach, describe, expect, it, vi } from 'vitest'
import { echoSavedConfig, echoSavedSession, ipc } from '@/tests/ipc-mock'
import { getParentPath, schedulePersistSession, usePanesStore } from '@/stores/panes-store'
import { useSelectionStore } from '@/stores/selection-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { selectEntries, setPaneState } from '@/tests/utils/stores'
import { withFakeTimers } from '@/tests/utils/timers'
import {
  FILTER_AND_SESSION_DEBOUNCE_MS,
  folderAt,
  resetPanesStoreTest,
  responder,
  serveRootListings,
} from './panes-store-helpers'

describe('panes-store navigation', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('navigates, sorts, and records an error', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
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
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'child'))
    await usePanesStore.getState().goUp('left')
    expect(usePanesStore.getState().panes.left.path).toBe(TEST_ROOT)
  })

  it('restores the previously selected folder as the keyboard focus when returning to its parent', async () => {
    serveRootListings({
      [TEST_ROOT]: [
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
        folderAt(windowsChildPath(TEST_ROOT, 'Beta')),
        folderAt(windowsChildPath(TEST_ROOT, 'Gamma')),
        folderAt(windowsChildPath(TEST_ROOT, 'Delta')),
      ],
      [windowsChildPath(TEST_ROOT, 'Gamma')]: [
        folderAt(windowsChildPath(TEST_ROOT, 'Gamma\\Nested A')),
        folderAt(windowsChildPath(TEST_ROOT, 'Gamma\\Nested B')),
      ],
    })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    selectEntries('left', [windowsChildPath(TEST_ROOT, 'Gamma')])
    usePanesStore.getState().setFocusedEntry('left', windowsChildPath(TEST_ROOT, 'Gamma'))

    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'Gamma'))
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe(
      windowsChildPath(TEST_ROOT, 'Gamma\\Nested A'),
    )

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe(
      windowsChildPath(TEST_ROOT, 'Gamma'),
    )
  })

  it('selects, focuses, and requests a reveal for the folder left behind when going up', async () => {
    serveRootListings({
      [TEST_ROOT]: [
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
        folderAt(windowsChildPath(TEST_ROOT, 'Gamma')),
      ],
      [windowsChildPath(TEST_ROOT, 'Gamma')]: [
        folderAt(windowsChildPath(TEST_ROOT, 'Gamma\\Nested')),
      ],
    })

    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'Gamma'))
    // Selecting something inside the child must not defeat the reveal: the
    // parent listing still highlights the folder we came back from.
    selectEntries('left', [windowsChildPath(TEST_ROOT, 'Gamma\\Nested')])

    await usePanesStore.getState().goUp('left')

    expect(usePanesStore.getState().panes.left.path).toBe(TEST_ROOT)
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe(
      windowsChildPath(TEST_ROOT, 'Gamma'),
    )
    expect(useSelectionStore.getState().selections.left).toEqual({
      selectedIds: [windowsChildPath(TEST_ROOT, 'Gamma')],
      anchorId: windowsChildPath(TEST_ROOT, 'Gamma'),
      focusedId: windowsChildPath(TEST_ROOT, 'Gamma'),
    })
    expect(usePanesStore.getState().revealScrollRequests.left).toBeGreaterThan(0)
  })

  it('highlights the folder returned from when going back lands on its parent', async () => {
    serveRootListings({
      [TEST_ROOT]: [
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
        folderAt(windowsChildPath(TEST_ROOT, 'Gamma')),
      ],
      [windowsChildPath(TEST_ROOT, 'Gamma')]: [
        folderAt(windowsChildPath(TEST_ROOT, 'Gamma\\Nested')),
      ],
    })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'Gamma'))
    selectEntries('left', [windowsChildPath(TEST_ROOT, 'Gamma\\Nested')])

    await usePanesStore.getState().goBack('left')

    expect(usePanesStore.getState().panes.left.path).toBe(TEST_ROOT)
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe(
      windowsChildPath(TEST_ROOT, 'Gamma'),
    )
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([
      windowsChildPath(TEST_ROOT, 'Gamma'),
    ])
  })

  it('does not reveal anything when a history step lands on a non-parent path', async () => {
    ipc.override('list_dir', (payload) => ({
      path: payload.path,
      entries: [folderAt(`${payload.path}\\Alpha`), folderAt(`${payload.path}\\Beta`)],
    }))

    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'one'))
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'two'))

    await usePanesStore.getState().goBack('left')

    expect(usePanesStore.getState().panes.left.path).toBe(windowsChildPath(TEST_ROOT, 'one'))
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([])
    expect(usePanesStore.getState().revealScrollRequests.left).toBeUndefined()
  })

  it('debounces filter draft then applies it', async () => {
    await withFakeTimers(async () => {
      await usePanesStore.getState().navigatePane('left', TEST_ROOT)
      usePanesStore.getState().setFilterDraft('left', 'Al')
      expect(usePanesStore.getState().panes.left.typing).toBe(true)
      await vi.advanceTimersByTimeAsync(FILTER_AND_SESSION_DEBOUNCE_MS)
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
      path: TEST_ROOT,
      filterDraft: 'report',
      filterApplied: 'report',
      typing: true,
    })

    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'child'))

    expect(usePanesStore.getState().panes.left.filterDraft).toBe('')
    expect(usePanesStore.getState().panes.left.filterApplied).toBe('')
    expect(usePanesStore.getState().panes.left.typing).toBe(false)
    expect(listDir).toHaveBeenCalledWith(expect.objectContaining({ filter: '' }))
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
    expect(
      listDir.mock.calls.map(([request]) => ({
        path: request.path,
        showHidden: request.showHidden,
      })),
    ).toEqual([
      { path: usePanesStore.getState().panes.left.path, showHidden: true },
      { path: usePanesStore.getState().panes.right.path, showHidden: true },
    ])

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
      await vi.advanceTimersByTimeAsync(FILTER_AND_SESSION_DEBOUNCE_MS)
      expect(save.mock.calls).toEqual([
        [{ session: expect.objectContaining({ activePane: 'left' }) }],
      ])
    })
  })
})
