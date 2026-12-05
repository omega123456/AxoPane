import { beforeEach, describe, expect, it, vi } from 'vitest'
import { echoSavedSession, ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { useRecentFoldersStore } from '@/stores/recent-folders-store'
import { useSelectionStore } from '@/stores/selection-store'
import { useTabsStore } from '@/stores/tabs-store'
import type { ListDirRequest, ListDirResponse } from '@/lib/types/ipc'
import { TEST_ROOT } from '@/tests/utils/fixture-constants'
import { EVERYTHING_INDEX_READY } from '@/tests/utils/index-status-fixtures'
import { withFakeTimers } from '@/tests/utils/timers'
import {
  FILTER_AND_SESSION_DEBOUNCE_MS,
  fileAt,
  folderAt,
  leftTabId,
  resetPanesStoreTest,
} from './panes-store-helpers'

describe('panes-store search reveals and recent folders', () => {
  const library = (payload: ListDirRequest): ListDirResponse => ({
    path: payload.path,
    entries: [folderAt(`${payload.path}\\Sub`), fileAt(`${payload.path}\\report.docx`)],
  })

  beforeEach(() => {
    resetPanesStoreTest()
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
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    const lockedId = leftTabId()
    usePanesStore.getState().setTabLocked('left', lockedId, true)
    await usePanesStore
      .getState()
      .navigatePane('left', 'C:\\work', { revealPath: 'C:\\work\\report.docx' })
    expect(useTabsStore.getState().panes.left.tabs.map((tab) => tab.path)).toEqual([
      TEST_ROOT,
      'C:\\work',
    ])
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
      await vi.advanceTimersByTimeAsync(FILTER_AND_SESSION_DEBOUNCE_MS)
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
