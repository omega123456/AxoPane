import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { useTabsStore } from '@/stores/tabs-store'
import { useThumbnailStore } from '@/stores/thumbnail-store'
import type { ThumbnailCandidateRequest } from '@/lib/types/ipc'
import { mockGridViewport } from '@/tests/utils/dom-stubs'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { setPaneState } from '@/tests/utils/stores'
import { tabInput } from '@/tests/utils/tab-fixtures'
import {
  DIR_PATH,
  file,
  folder,
  renderBothPanes,
  renderWithCommandBar,
  resetFilePaneTestStores,
  restoreRealTimers,
  seedPane,
} from './file-pane-helpers'

const GRID_VIEWPORT_WIDTH = 640
const GRID_VIEWPORT_HEIGHT = 480
const MOVED_TAB_PATH = windowsChildPath(TEST_ROOT, 'moved')
const DESTINATION_TAB_PATH = windowsChildPath(TEST_ROOT, 'destination')
const MOVED_PREVIEW_CANDIDATE: ThumbnailCandidateRequest = {
  path: windowsChildPath(TEST_ROOT, 'moved\\preview.png'),
  modifiedUnixSeconds: 1,
  sizeBytes: 1,
  isDirectory: false,
  priority: 'visible',
  order: 0,
}

type CrossPaneThumbnailScopes = {
  movedTabId: string
  destinationTabId: string
}

async function seedCrossPaneThumbnailScopes(): Promise<CrossPaneThumbnailScopes> {
  const tabs = useTabsStore.getState()
  const movedTabId = tabs.addTab('left', { ...tabInput(MOVED_TAB_PATH), viewMode: 'thumbnails' })
  const destinationTabId = tabs.panes.right.tabs[0].id
  tabs.patchActiveTab('left', { viewMode: 'thumbnails' })
  tabs.patchActiveTab('right', { path: DESTINATION_TAB_PATH, viewMode: 'thumbnails' })
  setPaneState('left', { path: MOVED_TAB_PATH })
  setPaneState('right', { path: DESTINATION_TAB_PATH })
  await useThumbnailStore
    .getState()
    .setVisibleCandidates(
      { paneId: 'left', tabId: movedTabId, path: MOVED_TAB_PATH, mode: 'thumbnails' },
      [MOVED_PREVIEW_CANDIDATE],
    )
  await useThumbnailStore
    .getState()
    .setVisibleCandidates(
      { paneId: 'right', tabId: destinationTabId, path: DESTINATION_TAB_PATH, mode: 'thumbnails' },
      [MOVED_PREVIEW_CANDIDATE],
    )
  return { movedTabId: movedTabId, destinationTabId: destinationTabId }
}

async function moveTabToRightPane(tabId: string) {
  await act(async () => {
    await usePanesStore.getState().moveTab({
      sourcePaneId: 'left',
      tabId: tabId,
      destinationPaneId: 'right',
      destinationIndex: 1,
    })
  })
}

describe('FilePane view modes', () => {
  beforeEach(() => {
    resetFilePaneTestStores()
  })

  afterEach(() => {
    restoreRealTimers()
  })

  it('renders the active tab graphical mode without a synthetic Parent item', () => {
    act(() => {
      useTabsStore.getState().patchActiveTab('left', { viewMode: 'icons' })
    })
    seedPane({
      path: windowsChildPath(TEST_ROOT, 'dir'),
      entries: [folder('Alpha'), file('notes.txt')],
    })

    renderWithCommandBar()

    expect(screen.getByRole('grid', { name: `Icons for ${DIR_PATH}` })).toBeInTheDocument()
    expect(screen.getAllByRole('gridcell').map((cell) => cell.textContent)).toEqual([
      'Alpha1 item',
      'notes.txt10 B',
    ])
    expect(screen.queryByRole('row', { name: 'Go to parent folder' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('View: Icons')).toBeInTheDocument()
  })

  it('keeps view mode tab-owned when another tab is selected', () => {
    act(() => {
      useTabsStore.getState().patchActiveTab('left', { viewMode: 'icons' })
      const tabId = useTabsStore.getState().addTab('left', {
        ...tabInput(windowsChildPath(TEST_ROOT, 'other')),
        viewMode: 'thumbnails',
      })
      useTabsStore.getState().setActiveTab('left', tabId)
    })
    seedPane({ path: windowsChildPath(TEST_ROOT, 'other'), entries: [file('Preview.png')] })

    renderWithCommandBar()

    expect(
      screen.getByRole('grid', {
        name: `Large thumbnails for ${windowsChildPath(TEST_ROOT, 'other')}`,
      }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('View: Large thumbnails')).toBeInTheDocument()
  })

  it('cancels superseded thumbnail scopes after an active cross-pane tab move', async () => {
    const cancel = vi.fn(() => undefined)
    ipc.override('cancel_thumbnails', cancel)
    const scopes = await seedCrossPaneThumbnailScopes()
    renderBothPanes()
    cancel.mockClear()

    await moveTabToRightPane(scopes.movedTabId)

    await waitFor(() => {
      expect(cancel).toHaveBeenCalledWith(
        expect.objectContaining({ paneId: 'left', tabId: scopes.movedTabId }),
      )
      expect(cancel).toHaveBeenCalledWith(
        expect.objectContaining({ paneId: 'right', tabId: scopes.destinationTabId }),
      )
    })
  })

  it('drops thumbnail results for the moved tab scope after a cross-pane tab move', async () => {
    ipc.override('cancel_thumbnails', () => undefined)
    const scopes = await seedCrossPaneThumbnailScopes()
    renderBothPanes()

    await moveTabToRightPane(scopes.movedTabId)

    useThumbnailStore.getState().applyThumbnailResults([
      {
        paneId: 'left',
        tabId: scopes.movedTabId,
        path: MOVED_TAB_PATH,
        generation: 1,
        fingerprintPath: MOVED_PREVIEW_CANDIDATE.path,
        modifiedUnixSeconds: MOVED_PREVIEW_CANDIDATE.modifiedUnixSeconds,
        sizeBytes: MOVED_PREVIEW_CANDIDATE.sizeBytes,
        state: 'ready',
        quality: 'high',
        dataUrl: 'data:image/png;base64,AA==',
      },
    ])
    expect(useThumbnailStore.getState().getRecord(MOVED_PREVIEW_CANDIDATE)).toBeUndefined()
  })

  it.each([
    ['icons', 'Icons'],
    ['thumbnails', 'Large thumbnails'],
  ] as const)('types into the filter from %s view', async (viewMode, viewLabel) => {
    const user = userEvent.setup()
    act(() => {
      useTabsStore.getState().patchActiveTab('left', { viewMode })
    })
    seedPane({ entries: [folder('Alpha'), folder('Media')] })

    renderWithCommandBar()
    screen.getByRole('grid', { name: `${viewLabel} for ${DIR_PATH}` }).focus()

    await user.keyboard('m')

    const filter = screen.getByRole('textbox', { name: 'Left pane filter' })
    expect(filter).toHaveFocus()
    expect(filter).toHaveValue('m')
    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.filterApplied).toBe('m')
    })
  })

  it.each([
    ['icons', 'Icons'],
    ['thumbnails', 'Large thumbnails'],
  ] as const)(
    'restores two-dimensional arrow navigation after deleting a filter in %s view',
    async (viewMode, viewLabel) => {
      const user = userEvent.setup()
      onTestFinished(mockGridViewport(GRID_VIEWPORT_WIDTH, GRID_VIEWPORT_HEIGHT))
      const entries = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'].map((name) =>
        folder(name),
      )
      act(() => {
        useTabsStore.getState().patchActiveTab('left', { viewMode })
      })
      // Clearing the typing filter re-lists the folder, so the listing has to
      // resolve back to the same grid the arrow assertions below expect.
      ipc.override('list_dir', (payload) => ({ path: payload.path, entries: entries }))
      seedPane({ entries: entries, focusedEntryId: 'Alpha' })

      renderWithCommandBar()
      const grid = screen.getByRole('grid', { name: `${viewLabel} for ${DIR_PATH}` })
      await waitFor(() => expect(grid).toHaveAttribute('aria-colcount', '3'))
      grid.focus()

      await user.keyboard('x{Backspace}')

      expect(screen.getByRole('textbox', { name: 'Left pane filter' })).toHaveFocus()
      await user.keyboard('{ArrowRight}')
      expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Beta')
      await user.keyboard('{ArrowDown}')
      expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Epsilon')
      await user.keyboard('{ArrowLeft}')
      expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Delta')
      await user.keyboard('{ArrowUp}')
      expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Alpha')
      await waitFor(() => expect(usePanesStore.getState().panes.left.typing).toBe(false))
    },
  )
})
