import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { FilePane } from '@/components/pane/FilePane'
import { usePanesStore } from '@/stores/panes-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { setPaneState, stubStoreAction } from '@/tests/utils/stores'
import {
  clickAt,
  file,
  folder,
  resetFilePaneTestStores,
  restoreRealTimers,
  seedPane,
} from './file-pane-helpers'

const FIRST_CLICK_MS = 100
const SECOND_CLICK_MS = 140
const STRAY_CLICK_MS = 180
const SECOND_PAIR_START_MS = 400
const SECOND_PAIR_END_MS = 440
const LATE_SINGLE_CLICK_MS = 2000

describe('FilePane parent row and keyboard navigation', () => {
  beforeEach(() => {
    resetFilePaneTestStores()
  })

  afterEach(() => {
    restoreRealTimers()
  })

  it('renders a synthetic parent row that navigates up on activation', async () => {
    const user = userEvent.setup()
    const goUp = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'goUp', goUp))
    seedPane({ path: windowsChildPath(TEST_ROOT, 'dir'), entries: [] })

    render(<FilePane paneId="left" />)
    const parentRow = screen.getByRole('row', { name: 'Go to parent folder' })
    expect(parentRow).toBeInTheDocument()
    expect(parentRow).toHaveTextContent('..')

    await user.dblClick(parentRow)
    expect(goUp).toHaveBeenCalledWith('left')
  })

  it('focuses the parent row on single click and activates it with Enter', async () => {
    const user = userEvent.setup()
    const goUp = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'goUp', goUp))
    seedPane({
      path: windowsChildPath(TEST_ROOT, 'dir'),
      entries: [folder('Alpha')],
      focusedEntryId: 'Alpha',
    })

    render(<FilePane paneId="left" />)
    const pane = screen.getByLabelText('Left pane')
    const parentRow = screen.getByRole('row', { name: 'Go to parent folder' })

    await user.click(parentRow)
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('..')

    pane.focus()
    await user.keyboard('{Enter}')
    expect(goUp).toHaveBeenCalledWith('left')
  })

  it('pairs raw parent-row clicks so consecutive double-clicks each go up one level', () => {
    const goUp = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'goUp', goUp))
    seedPane({ path: windowsChildPath(TEST_ROOT, 'a\\b'), entries: [] })

    const view = render(<FilePane paneId="left" />)
    const parentRow = () => screen.getByRole('row', { name: 'Go to parent folder' })

    // First double-click: the pair completes on the second click.
    clickAt(parentRow(), FIRST_CLICK_MS)
    expect(goUp).not.toHaveBeenCalled()
    clickAt(parentRow(), SECOND_CLICK_MS)
    expect(goUp.mock.calls).toEqual([['left']])

    setPaneState('left', { path: windowsChildPath(TEST_ROOT, 'a'), entries: [] })
    view.rerender(<FilePane paneId="left" />)

    // A stray click from the same generated burst is dropped entirely.
    clickAt(parentRow(), STRAY_CLICK_MS)
    expect(goUp.mock.calls).toEqual([['left']])

    // Second double-click — the webview may report these as OS clicks 3/4,
    // but pairing raw clicks still yields exactly one more level.
    clickAt(parentRow(), SECOND_PAIR_START_MS)
    clickAt(parentRow(), SECOND_PAIR_END_MS)
    expect(goUp.mock.calls).toEqual([['left'], ['left']])

    // A lone click much later only focuses, never navigates.
    clickAt(parentRow(), LATE_SINGLE_CLICK_MS)
    expect(goUp.mock.calls).toEqual([['left'], ['left']])
  })

  it('omits the parent row at a drive root', () => {
    seedPane({ path: 'C:\\', entries: [folder('Alpha')] })
    render(<FilePane paneId="left" />)
    expect(screen.queryByRole('row', { name: 'Go to parent folder' })).not.toBeInTheDocument()
  })

  it('focuses the parent row when arrowing up from the first entry', async () => {
    const user = userEvent.setup()
    seedPane({
      path: windowsChildPath(TEST_ROOT, 'dir'),
      entries: [folder('Alpha'), folder('Beta')],
      focusedEntryId: 'Alpha',
    })

    render(<FilePane paneId="left" />)
    const pane = screen.getByLabelText('Left pane')
    pane.focus()

    await user.keyboard('{ArrowUp}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('..')

    await user.keyboard('{ArrowDown}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Alpha')
  })

  it('jumps to the first and last row with Home and End', async () => {
    const user = userEvent.setup()
    seedPane({
      entries: [folder('Alpha'), folder('Beta'), folder('Gamma')],
      focusedEntryId: 'Beta',
    })

    render(<FilePane paneId="left" />)
    screen.getByLabelText('Left pane').focus()

    await user.keyboard('{End}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Gamma')

    await user.keyboard('{Home}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('..')
  })

  it('pages up and down by the number of visible rows', async () => {
    const user = userEvent.setup()
    const names = Array.from({ length: 10 }, (_, index) => `Entry${index}`)
    seedPane({
      entries: names.map((name) => folder(name)),
      focusedEntryId: 'Entry0',
    })

    render(<FilePane paneId="left" />)
    const scrollContainer = screen.getByTestId('file-pane-scroll-left')
    // Three rows tall (rowHeightPx is 30), so Page Down/Up should move by 3 rows.
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 90, configurable: true })
    screen.getByLabelText('Left pane').focus()

    await user.keyboard('{PageDown}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Entry3')

    await user.keyboard('{PageUp}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Entry0')
  })

  it('opens non-folder items with the OS default application on activation', async () => {
    const user = userEvent.setup()
    const openPath = vi.fn(() => undefined)
    ipc.override('open_path', openPath)
    seedPane({ entries: [file('Report.txt')], focusedEntryId: 'Report.txt' })

    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Report\.txt/ })

    await user.dblClick(row)
    expect(openPath).toHaveBeenCalledWith({ path: windowsChildPath(TEST_ROOT, 'Report.txt') })
  })

  it('handles arrow navigation, Ctrl+R refresh, and Backspace', async () => {
    const user = userEvent.setup()
    const refreshSizes = vi.fn(() => Promise.resolve())
    const goUp = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'refreshSizes', refreshSizes))
    onTestFinished(stubStoreAction(usePanesStore, 'goUp', goUp))
    seedPane({ entries: [folder('Alpha'), folder('Beta')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)
    const pane = screen.getByLabelText('Left pane')
    pane.focus()

    await user.keyboard('{ArrowDown}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Beta')
    await user.keyboard('{ArrowUp}')
    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Alpha')

    await user.keyboard('{Control>}r{/Control}')
    expect(refreshSizes).toHaveBeenCalledWith('left')

    await user.keyboard('{Backspace}')
    expect(goUp).toHaveBeenCalledWith('left')
  })
})
