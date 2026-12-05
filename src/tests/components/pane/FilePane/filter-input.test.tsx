import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { echoSavedSession, ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { listingOf, serveListingsByPath } from '@/tests/utils/listings'
import { stubStoreAction } from '@/tests/utils/stores'
import {
  folder,
  renderWithCommandBar,
  resetFilePaneTestStores,
  restoreRealTimers,
  seedPane,
} from './file-pane-helpers'

describe('FilePane filter input', () => {
  beforeEach(() => {
    resetFilePaneTestStores()
  })

  afterEach(() => {
    restoreRealTimers()
  })

  it('lets the filter input keep Backspace instead of triggering go up', async () => {
    const user = userEvent.setup()
    const goUp = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'goUp', goUp))
    seedPane({ entries: [folder('Alpha')], filterDraft: 'Media', filterApplied: 'Media' })

    renderWithCommandBar()
    const filter = screen.getByRole('textbox', { name: 'Left pane filter' })

    await user.click(filter)
    await user.keyboard('{Backspace}')

    expect(filter).toHaveValue('Medi')
    expect(goUp).not.toHaveBeenCalled()

    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.filterApplied).toBe('Medi')
    })
  })

  it('navigates and opens the filtered list while keeping focus in the filter input', async () => {
    const user = userEvent.setup()
    const betaPath = windowsChildPath(TEST_ROOT, 'Beta')
    serveListingsByPath(
      { [betaPath]: [folder('Nested')] },
      listingOf([folder('Alpha'), folder('Beta')]),
    )
    echoSavedSession()
    seedPane({
      path: TEST_ROOT,
      entries: [folder('Alpha'), folder('Beta')],
      focusedEntryId: 'Alpha',
    })

    renderWithCommandBar()
    const filter = screen.getByRole('textbox', { name: 'Left pane filter' })
    await user.click(filter)

    await user.keyboard('{ArrowDown}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Beta')
    // Arrow navigation must not steal focus away from the filter input.
    expect(document.activeElement).toBe(filter)

    await user.keyboard('{ArrowUp}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Alpha')
    expect(document.activeElement).toBe(filter)

    await user.keyboard('{ArrowDown}')
    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.path).toBe(windowsChildPath(TEST_ROOT, 'Beta'))
    })
    // Opening the folder returns focus to the pane shell so arrow keys keep working.
    expect(document.activeElement).toBe(screen.getByLabelText('Left pane'))
  })

  it('opens Search everywhere from the filter input and ignores pane keys while it is open', async () => {
    const user = userEvent.setup()
    seedPane({
      path: TEST_ROOT,
      entries: [folder('Alpha'), folder('Beta')],
      focusedEntryId: 'Alpha',
    })

    renderWithCommandBar()
    const filter = screen.getByRole('textbox', { name: 'Left pane filter' })
    await user.click(filter)
    await user.keyboard('{F4}')
    expect(useSearchPaletteStore.getState().isOpen).toBe(true)

    await user.click(screen.getByLabelText('Left pane'))
    await user.keyboard('{ArrowDown}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Alpha')
    act(() => useSearchPaletteStore.getState().reset())
  })

  it('clears the filter and returns focus to the pane on Escape', async () => {
    const user = userEvent.setup()
    // Clearing the filter reloads the folder; pin the result so the post-clear
    // list is deterministic.
    ipc.override('list_dir', (payload) => ({ path: payload.path, entries: [folder('Alpha')] }))
    seedPane({
      path: windowsChildPath(TEST_ROOT, 'dir'),
      entries: [folder('Alpha')],
      filterDraft: 'Media',
      filterApplied: 'Media',
    })

    renderWithCommandBar()
    const pane = screen.getByLabelText('Left pane')
    const filter = screen.getByRole('textbox', { name: 'Left pane filter' })

    await user.click(filter)
    await user.keyboard('{Escape}')

    expect(filter).toHaveValue('')
    // Focus is back on the pane shell, so arrow keys resume driving the list.
    expect(document.activeElement).toBe(pane)
  })

  it('still types ordinary characters into the focused filter input', async () => {
    const user = userEvent.setup()
    ipc.override('list_dir', (payload) => ({ path: payload.path, entries: [folder('Alpha')] }))
    seedPane({ entries: [folder('Alpha')], filterDraft: 'Me', filterApplied: 'Me' })

    renderWithCommandBar()
    const filter = screen.getByRole('textbox', { name: 'Left pane filter' })

    await user.click(filter)
    await user.keyboard('dia')

    expect(filter).toHaveValue('Media')
    // Let the debounced filter settle so its reload timer doesn't leak into the
    // next test.
    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.filterApplied).toBe('Media')
    })
  })
})
