import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { echoSavedSession, ipc } from '@/tests/ipc-mock'
import { FilePane } from '@/components/pane/FilePane'
import { usePanesStore } from '@/stores/panes-store'
import { useSelectionStore } from '@/stores/selection-store'
import { useTabsStore } from '@/stores/tabs-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { listingOf, serveListingsByPath } from '@/tests/utils/listings'
import { LEFT_PANE_LABEL, requireRowInPane } from '@/tests/utils/pane-rows'
import { setPaneState, stubStoreAction } from '@/tests/utils/stores'
import {
  doubleClick,
  folder,
  renderBothPanes,
  resetFilePaneTestStores,
  restoreRealTimers,
  seedPane,
} from './file-pane-helpers'

const FIRST_DBLCLICK_DETAIL = 2
const FIRST_DBLCLICK_MS = 100
const CONTINUATION_CLICK_DETAIL = 4
const CONTINUATION_CLICK_MS = 150
const MACRO_CLICK_DETAIL = 6
const MACRO_CLICK_MS = 250

describe('FilePane folder navigation and focus', () => {
  beforeEach(() => {
    resetFilePaneTestStores()
  })

  afterEach(() => {
    restoreRealTimers()
  })

  it('opens a folder in a new tab via middle-click', async () => {
    const user = userEvent.setup()
    ipc.override('list_dir', (payload) => ({ path: payload.path, entries: [] }))
    echoSavedSession()
    seedPane({ entries: [folder('Alpha')], focusedEntryId: 'Alpha' })
    const initialPath = useTabsStore.getState().panes.left.tabs[0].path

    render(<FilePane paneId="left" />)
    const row = requireRowInPane(LEFT_PANE_LABEL, 'Alpha')

    await user.pointer({ keys: '[MouseMiddle]', target: row })
    expect(useTabsStore.getState().panes.left.tabs.map((tab) => tab.path)).toEqual([
      initialPath,
      windowsChildPath(TEST_ROOT, 'Alpha'),
    ])
  })

  it('ignores a rapid folder continuation but accepts a later macro invocation', () => {
    const navigatePane = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'navigatePane', navigatePane))
    const alphaPath = windowsChildPath(TEST_ROOT, 'Alpha')
    seedPane({
      entries: [folder('Alpha')],
      focusedEntryId: 'Alpha',
    })

    const view = render(<FilePane paneId="left" />)
    doubleClick(
      screen.getByRole('row', { name: /Alpha/ }),
      FIRST_DBLCLICK_DETAIL,
      FIRST_DBLCLICK_MS,
    )

    setPaneState('left', {
      path: alphaPath,
      entries: [folder('Alpha')],
      focusedEntryId: 'Alpha',
    })
    view.rerender(<FilePane paneId="left" />)

    const row = screen.getByRole('row', { name: /Alpha/ })
    doubleClick(row, CONTINUATION_CLICK_DETAIL, CONTINUATION_CLICK_MS)
    expect(navigatePane.mock.calls).toEqual([['left', alphaPath]])

    doubleClick(row, MACRO_CLICK_DETAIL, MACRO_CLICK_MS)
    expect(navigatePane.mock.calls).toEqual([
      ['left', alphaPath],
      ['left', alphaPath],
    ])
  })

  it('keeps pane keyboard focus after opening a folder with the mouse', async () => {
    const user = userEvent.setup()
    const alphaPath = windowsChildPath(TEST_ROOT, 'Alpha')
    serveListingsByPath(
      { [alphaPath]: [folder('Nested A'), folder('Nested B')] },
      listingOf([folder('Alpha')]),
    )
    echoSavedSession()
    seedPane({ path: TEST_ROOT, entries: [folder('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)
    const pane = screen.getByLabelText('Left pane')
    const row = within(pane).getByRole('row', { name: /Alpha/ })

    await user.dblClick(row)
    await screen.findByRole('row', { name: /Nested A/ })

    expect(document.activeElement).toBe(pane)

    await user.keyboard('{ArrowDown}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Nested B')
  })

  it('highlights and reveals the folder navigated back from when going up', async () => {
    const user = userEvent.setup()
    const alphaPath = windowsChildPath(TEST_ROOT, 'Alpha')
    serveListingsByPath(
      { [alphaPath]: [folder('Nested A')] },
      listingOf([folder('Alpha'), folder('Beta')]),
    )
    echoSavedSession()
    seedPane({
      path: TEST_ROOT,
      entries: [folder('Alpha'), folder('Beta')],
      focusedEntryId: 'Alpha',
    })

    render(<FilePane paneId="left" />)
    const pane = screen.getByLabelText('Left pane')
    await user.dblClick(within(pane).getByRole('row', { name: /Alpha/ }))
    await screen.findByRole('row', { name: /Nested A/ })

    // Selecting inside the child must not defeat the highlight on the way up.
    await user.click(within(pane).getByRole('row', { name: /Nested A/ }))
    // Navigate up one level directly (goUp delegates here; other tests in this
    // file stub the goUp action on the store, and zustand reset() does not
    // restore actions, so the wrapper itself is covered by the store tests).
    await act(async () => {
      await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    })

    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Alpha')
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Alpha'])
    const alphaRow = await within(pane).findByRole('row', { name: /Alpha/ })
    expect(alphaRow.className).toContain('bg-light-tint dark:bg-dark-tint')
  })

  it('moves DOM focus into a pane when a tab is opened into it via openTabFromPath', async () => {
    ipc.override('list_dir', (payload) => ({ path: payload.path, entries: [folder('Alpha')] }))
    echoSavedSession()

    renderBothPanes()

    const rightPane = screen.getByLabelText('Right pane')
    expect(document.activeElement).not.toBe(rightPane)

    await act(async () => {
      await usePanesStore.getState().openTabFromPath('right', TEST_ROOT)
    })

    expect(document.activeElement).toBe(rightPane)
    expect(usePanesStore.getState().activePaneId).toBe('right')
  })
})
