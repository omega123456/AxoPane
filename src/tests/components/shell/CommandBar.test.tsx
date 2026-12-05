import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, onTestFinished, vi } from 'vitest'
import { CommandBar } from '@/components/shell/CommandBar'
import { registerPaneFilterKeys } from '@/lib/pane-filter-keys'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { useConfigStore } from '@/stores/config-store'
import { usePanesStore } from '@/stores/panes-store'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import { useKeymapStore } from '@/stores/keymap-store'
import { useSettingsStore } from '@/stores/settings-store'
import { useTabsStore } from '@/stores/tabs-store'
import type { DirectoryEntry } from '@/lib/types/ipc'
import {
  EVERYTHING_INDEX_READY,
  EVERYTHING_INDEX_UNAVAILABLE,
  macIndexStatus,
} from '@/tests/utils/index-status-fixtures'
import { directoryEntry } from '@/tests/utils/entry-fixtures'
import { resetAppStores, setPaneState, stubStoreAction } from '@/tests/utils/stores'

function folderEntries(count: number): DirectoryEntry[] {
  return Array.from({ length: count }, (_, index) =>
    directoryEntry(`C:\\Users\\Omega\\dir-${index}`, {
      id: `dir-${index}`,
      itemCount: 1,
    }),
  )
}

function renderBar(theme: 'light' | 'dark' = 'light', setTheme = vi.fn()) {
  return render(
    <>
      <CommandBar theme={theme} setTheme={setTheme} />
      <section data-pane-id="left" tabIndex={0} aria-label="Left pane" />
      <section data-pane-id="right" tabIndex={0} aria-label="Right pane" />
    </>,
  )
}

const calculateName = 'Calculate all folder sizes in Left pane'
const AUTO_SIZE_FOLDER_THRESHOLD = 500
const OVER_AUTO_SIZE_FOLDER_THRESHOLD = 501
const TWO_FOLDERS = 2

beforeEach(() => {
  resetAppStores()
  useActionDialogStore.getState().close()
  useSettingsStore.getState().close()
})

describe('CommandBar', () => {
  it('runs Back, Up, Refresh, ~ and / against the active pane', async () => {
    const user = userEvent.setup()
    const goBack = vi.fn(() => Promise.resolve())
    const goUp = vi.fn(() => Promise.resolve())
    const refreshSizes = vi.fn(() => Promise.resolve())
    const navigatePane = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'goBack', goBack))
    onTestFinished(stubStoreAction(usePanesStore, 'goUp', goUp))
    onTestFinished(stubStoreAction(usePanesStore, 'refreshSizes', refreshSizes))
    onTestFinished(stubStoreAction(usePanesStore, 'navigatePane', navigatePane))
    act(() => {
      usePanesStore.setState({ activePaneId: 'right' })
    })
    setPaneState('right', { history: ['D:\\', 'D:\\src'], historyIndex: 1 })

    renderBar()

    expect(screen.getByRole('toolbar', { name: 'Command bar' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back in Right pane' }))
    await user.click(screen.getByRole('button', { name: 'Up in Right pane' }))
    const refresh = screen.getByRole('button', { name: 'Refresh Right pane' })
    expect(refresh).toHaveAttribute('title', 'Refresh')
    await user.click(refresh)
    await user.click(screen.getByRole('button', { name: 'Navigate to ~' }))
    await user.click(screen.getByRole('button', { name: 'Navigate to /' }))

    expect(goBack).toHaveBeenCalledWith('right')
    expect(goUp).toHaveBeenCalledWith('right')
    expect(refreshSizes).toHaveBeenCalledWith('right')
    expect(navigatePane.mock.calls).toEqual([
      ['right', '~'],
      ['right', '/'],
    ])
  })

  it('disables Back with no history', () => {
    renderBar()

    expect(screen.getByRole('button', { name: 'Back in Left pane' })).toBeDisabled()
  })

  it('opens the create folder and file dialogs for the active pane', async () => {
    const user = userEvent.setup()
    renderBar()

    await user.click(screen.getByRole('button', { name: 'Create new folder in Left pane' }))
    expect(useActionDialogStore.getState().dialog).toEqual({ kind: 'newFolder', paneId: 'left' })

    await user.click(screen.getByRole('button', { name: 'Create new file in Left pane' }))
    expect(useActionDialogStore.getState().dialog).toEqual({ kind: 'newFile', paneId: 'left' })
  })

  it('changes the active tab view through the View menu', async () => {
    const user = userEvent.setup()
    renderBar()

    await user.click(screen.getByRole('button', { name: 'View: Details' }))
    await user.click(screen.getByRole('menuitemradio', { name: 'Icons' }))

    const tabs = useTabsStore.getState().panes.left
    expect(tabs.tabs[tabs.activeTabIndex]?.viewMode).toBe('icons')
  })

  it('shows the size action when sizing is unavailable and opens its confirmation', async () => {
    const user = userEvent.setup()
    usePanesStore.setState({
      folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
    })
    renderBar()

    const button = screen.getByRole('button', { name: calculateName })
    expect(button).toHaveAttribute('title', 'Calculate all folder sizes')
    await user.click(button)

    expect(useActionDialogStore.getState().dialog).toEqual({
      kind: 'calculateAllSizes',
      paneId: 'left',
    })
  })

  it('uses availability, configuration and the folder threshold for the size action', () => {
    usePanesStore.setState({
      folderSizeIndexStatus: macIndexStatus(),
    })
    act(() => useConfigStore.setState({ autoFolderSize: true }))
    setPaneState('left', { entries: folderEntries(AUTO_SIZE_FOLDER_THRESHOLD) })
    renderBar()
    expect(screen.queryByRole('button', { name: calculateName })).not.toBeInTheDocument()

    setPaneState('left', { entries: folderEntries(OVER_AUTO_SIZE_FOLDER_THRESHOLD) })
    expect(screen.getByRole('button', { name: calculateName })).toBeInTheDocument()

    setPaneState('left', { entries: [] })
    act(() => useConfigStore.setState({ autoFolderSize: false }))
    expect(screen.getByRole('button', { name: calculateName })).toBeInTheDocument()
  })

  it('shows the size action when automatic sizing left a folder unknown', () => {
    usePanesStore.setState({
      folderSizeIndexStatus: macIndexStatus(),
    })
    const entries = folderEntries(TWO_FOLDERS)
    setPaneState('left', { entries })
    renderBar()
    expect(screen.queryByRole('button', { name: calculateName })).not.toBeInTheDocument()

    act(() =>
      usePanesStore
        .getState()
        .applySizeStates([
          { path: entries[1].path, state: 'unknown', source: 'index', sizeBytes: null },
        ]),
    )
    expect(screen.getByRole('button', { name: calculateName })).toBeInTheDocument()
  })

  it('shows Search everywhere only with a backend and toggles the palette', async () => {
    const user = userEvent.setup()
    renderBar()
    expect(screen.queryByRole('button', { name: 'Search everywhere' })).toBeNull()

    act(() => {
      usePanesStore.setState({
        folderSizeIndexStatus: EVERYTHING_INDEX_READY,
      })
    })
    const button = screen.getByRole('button', { name: 'Search everywhere' })
    expect(button).toHaveAttribute('title', 'Search everywhere (F4)')
    await user.click(button)
    expect(useSearchPaletteStore.getState().isOpen).toBe(true)
    expect(button).toHaveAttribute('aria-pressed', 'true')
    await user.click(button)
    expect(useSearchPaletteStore.getState().isOpen).toBe(false)

    act(() => useKeymapStore.getState().setBinding('searchEverywhere', []))
    expect(screen.getByRole('button', { name: 'Search everywhere' })).toHaveAttribute(
      'title',
      'Search everywhere',
    )
    act(() => useKeymapStore.getState().reset())
  })

  it('toggles hidden files with a pressed state', async () => {
    const user = userEvent.setup()
    const setShowHiddenFiles = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'setShowHiddenFiles', setShowHiddenFiles))
    act(() => {
      usePanesStore.setState({ showHiddenFiles: true })
    })
    renderBar()

    const hidden = screen.getByRole('button', { name: 'Hidden files' })
    expect(hidden).toHaveAttribute('aria-pressed', 'true')
    expect(hidden).toHaveAttribute('title', 'Hidden files (on)')
    await user.click(hidden)

    expect(setShowHiddenFiles).toHaveBeenCalledWith(false)
  })

  it('opens settings and flips the theme', async () => {
    const user = userEvent.setup()
    const setTheme = vi.fn()
    const view = renderBar('light', setTheme)

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(useSettingsStore.getState().isOpen).toBe(true)

    await user.click(screen.getByRole('button', { name: 'Dark theme' }))
    expect(setTheme).toHaveBeenCalledWith('dark')

    view.unmount()
    renderBar('dark', setTheme)
    await user.click(screen.getByRole('button', { name: 'Light theme' }))
    expect(setTheme).toHaveBeenLastCalledWith('light')
  })

  it("binds the one filter to the active pane's own text and folder name", async () => {
    const user = userEvent.setup()
    setPaneState('left', { path: 'C:\\Users\\Omega', filterDraft: 'doc' })
    setPaneState('right', { path: 'D:\\Projects\\src', filterDraft: '' })
    renderBar()

    const leftFilter = screen.getByRole('textbox', { name: 'Left pane filter' })
    expect(leftFilter).toHaveValue('doc')
    expect(leftFilter).toHaveAttribute('placeholder', 'Filter Omega')

    act(() => usePanesStore.getState().setActivePane('right'))
    const rightFilter = screen.getByRole('textbox', { name: 'Right pane filter' })
    expect(rightFilter).toHaveValue('')
    expect(rightFilter).toHaveAttribute('placeholder', 'Filter src')

    await user.type(rightFilter, 'a')
    expect(usePanesStore.getState().panes.right.filterDraft).toBe('a')
    // The other pane keeps its own filter text.
    expect(usePanesStore.getState().panes.left.filterDraft).toBe('doc')
  })

  it('forwards list keys to the active pane and clears on Escape', async () => {
    const user = userEvent.setup()
    const leftKeys = vi.fn()
    const rightKeys = vi.fn()
    const unregisterLeft = registerPaneFilterKeys('left', (event) => leftKeys(event.key))
    const unregisterRight = registerPaneFilterKeys('right', (event) => rightKeys(event.key))
    const clearFilter = vi.fn()
    onTestFinished(stubStoreAction(usePanesStore, 'clearFilter', clearFilter))
    try {
      renderBar()
      const filter = screen.getByRole('textbox', { name: 'Left pane filter' })
      filter.focus()

      await user.keyboard('{ArrowDown}')
      expect(leftKeys).toHaveBeenCalledWith('ArrowDown')
      expect(rightKeys).not.toHaveBeenCalled()

      await user.keyboard('{Escape}')
      expect(clearFilter).toHaveBeenCalledWith('left')
      expect(document.activeElement).toHaveAttribute('data-pane-id', 'left')
      expect(leftKeys).not.toHaveBeenCalledWith('Escape')
    } finally {
      unregisterLeft()
      unregisterRight()
    }
  })
})
