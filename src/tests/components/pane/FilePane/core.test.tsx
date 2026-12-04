import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { ActionDialog } from '@/components/dialogs/ActionDialog'
import { ContextMenu } from '@/components/menus/ContextMenu'
import { FilePane } from '@/components/pane/FilePane'
import { VISIBLE_RANGE_REQUEST_DEBOUNCE_MS } from '@/components/pane/use-visible-range-requests'
import { CommandBar } from '@/components/shell/CommandBar'
import { executeCommand } from '@/lib/commands'
import { resolveCommandForEvent } from '@/lib/keymap'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { useClipboardStore } from '@/stores/clipboard-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { useKeymapStore } from '@/stores/keymap-store'
import { useNativeMenuWarmStore } from '@/stores/native-menu-warm-store'
import { usePanesStore } from '@/stores/panes-store'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import { useSelectionStore } from '@/stores/selection-store'
import { useTabsStore } from '@/stores/tabs-store'
import { useThumbnailStore } from '@/stores/thumbnail-store'
import { mockComputedWidth } from '@/tests/element-width'
import type {
  DirectoryEntry,
  LoadNativeMenuRequest,
  ThumbnailCandidateRequest,
  WarmNativeMenusRequest,
} from '@/lib/types/ipc'

const originalPlatform = navigator.platform

function setPlatform(value: string) {
  Object.defineProperty(navigator, 'platform', { value, configurable: true })
}

function entry(name: string, isDir = true): DirectoryEntry {
  return {
    id: name,
    name,
    path: `C:\\root\\${name}`,
    isDir,
    sizeBytes: isDir ? null : 10,
    itemCount: isDir ? 1 : null,
    typeLabel: isDir ? 'Folder' : 'File',
    modifiedAt: null,
    createdAt: null,
    attributes: [],
    isHidden: false,
    isSystem: false,
  }
}

function seedPane(partial: Partial<ReturnType<typeof usePanesStore.getState>['panes']['left']>) {
  usePanesStore.setState((state) => ({
    panes: {
      ...state.panes,
      left: { ...state.panes.left, path: 'C:\\root\\dir', ...partial },
    },
  }))
}

/** The shared filter and view menu live in the command bar, outside the pane. */
function renderWithCommandBar() {
  return render(
    <>
      <CommandBar theme="light" setTheme={() => undefined} />
      <FilePane paneId="left" />
    </>,
  )
}

function doubleClick(target: Element, detail: number, timeStamp: number) {
  const event = new MouseEvent('dblclick', { bubbles: true, detail })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  fireEvent(target, event)
}

function clickAt(target: Element, timeStamp: number) {
  const event = new MouseEvent('click', { bubbles: true, detail: 1 })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  fireEvent(target, event)
}

beforeEach(() => {
  ipc.install()
  usePanesStore.getState().reset()
  useTabsStore.getState().reset()
  useSelectionStore.getState().reset()
  useInlineRenameStore.getState().reset()
  useActionDialogStore.getState().close()
  useNativeMenuWarmStore.getState().resetWarmedTypeKeys()
  useThumbnailStore.getState().reset()
})

afterEach(() => {
  vi.useRealTimers()
  setPlatform(originalPlatform)
})

describe('FilePane state rendering', () => {
  it('renders the active tab graphical mode without a synthetic Parent item', () => {
    act(() => {
      useTabsStore.getState().patchActiveTab('left', { viewMode: 'icons' })
    })
    seedPane({ path: 'C:\\root\\dir', entries: [entry('Alpha'), entry('notes.txt', false)] })

    renderWithCommandBar()

    expect(screen.getByRole('grid', { name: 'Icons for C:\\root\\dir' })).toBeInTheDocument()
    expect(screen.getAllByRole('gridcell')).toHaveLength(2)
    expect(screen.queryByRole('row', { name: 'Go to parent folder' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('View: Icons')).toBeInTheDocument()
  })

  it('keeps view mode tab-owned when another tab is selected', () => {
    act(() => {
      useTabsStore.getState().patchActiveTab('left', { viewMode: 'icons' })
      const tabId = useTabsStore.getState().addTab('left', {
        path: 'C:\\root\\other',
        sortKey: 'name',
        sortDirection: 'asc',
        filter: '',
        viewMode: 'thumbnails',
      })
      useTabsStore.getState().setActiveTab('left', tabId)
    })
    seedPane({ path: 'C:\\root\\other', entries: [entry('Preview.png', false)] })

    renderWithCommandBar()

    expect(
      screen.getByRole('grid', { name: 'Large thumbnails for C:\\root\\other' }),
    ).toBeInTheDocument()
    expect(screen.getByLabelText('View: Large thumbnails')).toBeInTheDocument()
  })

  it('cancels superseded thumbnail scopes after an active cross-pane tab move', async () => {
    const cancel = vi.fn(() => undefined)
    ipc.override('cancel_thumbnails', cancel)
    const tabs = useTabsStore.getState()
    const movedTabId = tabs.addTab('left', {
      path: 'C:\\root\\moved',
      sortKey: 'name',
      sortDirection: 'asc',
      filter: '',
      viewMode: 'thumbnails',
    })
    const destinationTabId = tabs.panes.right.tabs[0].id
    tabs.patchActiveTab('left', { viewMode: 'thumbnails' })
    tabs.patchActiveTab('right', { path: 'C:\\root\\destination', viewMode: 'thumbnails' })
    usePanesStore.setState((state) => ({
      panes: {
        ...state.panes,
        left: { ...state.panes.left, path: 'C:\\root\\moved' },
        right: { ...state.panes.right, path: 'C:\\root\\destination' },
      },
    }))
    const candidate: ThumbnailCandidateRequest = {
      path: 'C:\\root\\moved\\preview.png',
      modifiedUnixSeconds: 1,
      sizeBytes: 1,
      isDirectory: false,
      priority: 'visible',
      order: 0,
    }
    await useThumbnailStore
      .getState()
      .setVisibleCandidates(
        { paneId: 'left', tabId: movedTabId, path: 'C:\\root\\moved', mode: 'thumbnails' },
        [candidate],
      )
    await useThumbnailStore.getState().setVisibleCandidates(
      {
        paneId: 'right',
        tabId: destinationTabId,
        path: 'C:\\root\\destination',
        mode: 'thumbnails',
      },
      [candidate],
    )

    render(
      <>
        <FilePane paneId="left" />
        <FilePane paneId="right" />
      </>,
    )
    cancel.mockClear()

    await act(async () => {
      await usePanesStore.getState().moveTab({
        sourcePaneId: 'left',
        tabId: movedTabId,
        destinationPaneId: 'right',
        destinationIndex: 1,
      })
    })

    await waitFor(() => {
      expect(cancel).toHaveBeenCalledWith(
        expect.objectContaining({ paneId: 'left', tabId: movedTabId }),
      )
      expect(cancel).toHaveBeenCalledWith(
        expect.objectContaining({ paneId: 'right', tabId: destinationTabId }),
      )
    })
    useThumbnailStore.getState().applyThumbnailResults([
      {
        paneId: 'left',
        tabId: movedTabId,
        path: 'C:\\root\\moved',
        generation: 1,
        fingerprintPath: candidate.path,
        modifiedUnixSeconds: candidate.modifiedUnixSeconds,
        sizeBytes: candidate.sizeBytes,
        state: 'ready',
        quality: 'high',
        dataUrl: 'data:image/png;base64,AA==',
      },
    ])
    expect(useThumbnailStore.getState().getRecord(candidate)).toBeUndefined()
  })

  it.each([
    ['icons', 'Icons'],
    ['thumbnails', 'Large thumbnails'],
  ] as const)('types into the filter from %s view', async (viewMode, viewLabel) => {
    const user = userEvent.setup()
    act(() => {
      useTabsStore.getState().patchActiveTab('left', { viewMode })
    })
    seedPane({ entries: [entry('Alpha'), entry('Media')] })

    renderWithCommandBar()
    screen.getByRole('grid', { name: `${viewLabel} for C:\\root\\dir` }).focus()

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
      const getBoundingClientRect = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockReturnValue(DOMRect.fromRect({ width: 640, height: 480 }))
      const computedWidth = mockComputedWidth(640)
      const entries = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'].map((name) =>
        entry(name),
      )
      try {
        act(() => {
          useTabsStore.getState().patchActiveTab('left', { viewMode })
        })
        // Clearing the typing filter re-lists the folder, so the listing has to
        // resolve back to the same grid the arrow assertions below expect.
        ipc.override('list_dir', (payload) => ({ path: payload.path, entries }))
        seedPane({ entries, focusedEntryId: 'Alpha' })

        renderWithCommandBar()
        const grid = screen.getByRole('grid', { name: `${viewLabel} for C:\\root\\dir` })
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
      } finally {
        getBoundingClientRect.mockRestore()
        computedWidth.mockRestore()
      }
    },
  )

  it('renders the loading skeleton only after loading persists past the delay', () => {
    vi.useFakeTimers()
    try {
      seedPane({ loading: true })
      render(<FilePane paneId="left" />)

      // Suppressed initially to avoid a flash on fast loads.
      expect(screen.queryByRole('status', { name: 'Loading folder' })).not.toBeInTheDocument()

      act(() => {
        vi.advanceTimersByTime(1000)
      })

      expect(screen.getByRole('status', { name: 'Loading folder' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not flash the loading skeleton when a load resolves quickly', () => {
    vi.useFakeTimers()
    try {
      seedPane({ loading: true })
      const view = render(<FilePane paneId="left" />)

      act(() => {
        vi.advanceTimersByTime(200)
      })
      // Loading finishes before the delay elapses.
      act(() => {
        seedPane({ loading: false })
        view.rerender(<FilePane paneId="left" />)
      })

      act(() => {
        vi.advanceTimersByTime(1000)
      })

      expect(screen.queryByRole('status', { name: 'Loading folder' })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders the empty state at a root with no parent', () => {
    seedPane({ path: 'C:\\', entries: [] })
    render(<FilePane paneId="left" />)
    expect(screen.getByText('This folder is empty')).toBeInTheDocument()
    expect(screen.queryByRole('row', { name: 'Go to parent folder' })).not.toBeInTheDocument()
  })

  it('keeps unknown item counts rendered as an em dash', () => {
    seedPane({ entries: [{ ...entry('Alpha'), itemCount: null }] })
    render(<FilePane paneId="left" />)
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
  })

  it('shows explicit items-sort pending feedback without changing row placeholders', () => {
    seedPane({
      sortKey: 'items',
      sortDirection: 'desc',
      itemsSortStatus: 'counting',
      entries: [{ ...entry('Alpha'), itemCount: null }],
    })

    render(<FilePane paneId="left" />)

    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Items' })).toHaveAccessibleDescription(
      'Counting items. Current row order will update when counting finishes.',
    )
  })

  it('debounces visible-row item-count enrichment to the current viewport range', () => {
    vi.useFakeTimers()
    const originalRequestVisibleItemCounts = usePanesStore.getState().requestVisibleItemCounts
    const requestVisibleItemCounts = vi.fn(() => Promise.resolve())
    act(() => {
      usePanesStore.setState({ requestVisibleItemCounts })
    })

    try {
      seedPane({
        path: 'C:\\root',
        entries: [
          { ...entry('Alpha'), itemCount: null },
          { ...entry('Beta'), itemCount: null },
          { ...entry('Gamma'), itemCount: null },
        ],
      })

      render(<FilePane paneId="left" />)
      act(() => {
        vi.runOnlyPendingTimers()
      })

      expect(requestVisibleItemCounts).toHaveBeenCalledWith('left', {
        startIndex: 0,
        endIndex: 2,
        viewportCount: 3,
      })
      expect(requestVisibleItemCounts).toHaveBeenCalledTimes(1)
    } finally {
      act(() => {
        usePanesStore.setState({ requestVisibleItemCounts: originalRequestVisibleItemCounts })
      })
      vi.useRealTimers()
    }
  })

  it('does not spam visible-row count requests across unrelated rerenders', () => {
    vi.useFakeTimers()
    const originalRequestVisibleItemCounts = usePanesStore.getState().requestVisibleItemCounts
    const requestVisibleItemCounts = vi.fn(() => Promise.resolve())
    act(() => {
      usePanesStore.setState({ requestVisibleItemCounts })
    })

    try {
      seedPane({
        path: 'C:\\root',
        entries: [
          { ...entry('Alpha'), itemCount: null },
          { ...entry('Beta'), itemCount: null },
        ],
      })

      const view = render(<FilePane paneId="left" />)
      act(() => {
        usePanesStore.setState((state) => ({
          activePaneId: state.activePaneId === 'left' ? 'right' : 'left',
        }))
        view.rerender(<FilePane paneId="left" />)
        vi.runOnlyPendingTimers()
      })

      expect(requestVisibleItemCounts).toHaveBeenCalledTimes(1)
    } finally {
      act(() => {
        usePanesStore.setState({ requestVisibleItemCounts: originalRequestVisibleItemCounts })
      })
      vi.useRealTimers()
    }
  })

  it('renders a synthetic parent row that navigates up on activation', async () => {
    const user = userEvent.setup()
    const goUp = vi.fn(() => Promise.resolve())
    usePanesStore.setState({ goUp })
    seedPane({ path: 'C:\\root\\dir', entries: [] })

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
    usePanesStore.setState({ goUp })
    seedPane({ path: 'C:\\root\\dir', entries: [entry('Alpha')], focusedEntryId: 'Alpha' })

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
    const originalGoUp = usePanesStore.getState().goUp
    const goUp = vi.fn(() => Promise.resolve())
    try {
      usePanesStore.setState({ goUp })
      seedPane({ path: 'C:\\root\\a\\b', entries: [] })

      const view = render(<FilePane paneId="left" />)
      const parentRow = () => screen.getByRole('row', { name: 'Go to parent folder' })

      // First double-click: the pair completes on the second click.
      clickAt(parentRow(), 100)
      expect(goUp).not.toHaveBeenCalled()
      clickAt(parentRow(), 140)
      expect(goUp).toHaveBeenCalledOnce()

      act(() => {
        usePanesStore.setState((state) => ({
          panes: {
            ...state.panes,
            left: { ...state.panes.left, path: 'C:\\root\\a', entries: [] },
          },
        }))
      })
      view.rerender(<FilePane paneId="left" />)

      // A stray click from the same generated burst is dropped entirely.
      clickAt(parentRow(), 180)
      expect(goUp).toHaveBeenCalledOnce()

      // Second double-click — the webview may report these as OS clicks 3/4,
      // but pairing raw clicks still yields exactly one more level.
      clickAt(parentRow(), 400)
      clickAt(parentRow(), 440)
      expect(goUp).toHaveBeenCalledTimes(2)

      // A lone click much later only focuses, never navigates.
      clickAt(parentRow(), 2000)
      expect(goUp).toHaveBeenCalledTimes(2)
    } finally {
      act(() => {
        usePanesStore.setState({ goUp: originalGoUp })
      })
    }
  })

  it('omits the parent row at a drive root', () => {
    seedPane({ path: 'C:\\', entries: [entry('Alpha')] })
    render(<FilePane paneId="left" />)
    expect(screen.queryByRole('row', { name: 'Go to parent folder' })).not.toBeInTheDocument()
  })

  it('focuses the parent row when arrowing up from the first entry', async () => {
    const user = userEvent.setup()
    seedPane({
      path: 'C:\\root\\dir',
      entries: [entry('Alpha'), entry('Beta')],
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
      entries: [entry('Alpha'), entry('Beta'), entry('Gamma')],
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
      entries: names.map((name) => entry(name)),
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

  it('renders the error state', () => {
    seedPane({ error: 'Something broke' })
    render(<FilePane paneId="left" />)
    expect(screen.getByRole('alert')).toHaveTextContent('Something broke')
  })

  // Regression guard: on macOS with auto-hidden overlay scrollbars, a pane that
  // is wider than its viewport must keep the transient vertical/horizontal
  // scrollbar affordances on the visible pane edges instead of on the far edge
  // of the scrolled file-table canvas.
  it('uses vertical scroll containment for trackpad scrolling', () => {
    setPlatform('MacIntel')
    seedPane({ entries: [entry('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const headerScroller = screen.getByTestId('file-pane-header-scroll-left')
    const scroller = screen.getByTestId('file-pane-scroll-left')
    const horizontalScroller = screen.getByTestId('file-pane-horizontal-scroll-left')
    expect(headerScroller).toHaveClass('overflow-hidden')
    expect(scroller).toHaveClass(
      'overflow-x-hidden',
      'overflow-y-auto',
      'overscroll-contain',
      'pb-2',
    )
    expect(horizontalScroller).toHaveClass(
      'absolute',
      'inset-x-0',
      'bottom-0',
      'overflow-x-auto',
      'overflow-y-hidden',
    )
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    expect(row.parentElement).toHaveClass('inset-x-0.75')
  })

  it('keeps the header aligned with the pane body while horizontally scrolling on macOS', () => {
    setPlatform('MacIntel')
    seedPane({ entries: [entry('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const header = screen.getByTestId('file-pane-header-scroll-left')
    const horizontalScroller = screen.getByTestId('file-pane-horizontal-scroll-left')

    Object.defineProperty(header, 'scrollLeft', {
      configurable: true,
      writable: true,
      value: 0,
    })

    fireEvent.scroll(horizontalScroller, { target: { scrollLeft: 128 } })

    expect(header.scrollLeft).toBe(128)
  })

  it('routes macOS horizontal wheel deltas to the pinned horizontal scroller', () => {
    setPlatform('MacIntel')
    seedPane({ entries: [entry('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const header = screen.getByTestId('file-pane-header-scroll-left')
    const scroller = screen.getByTestId('file-pane-scroll-left')
    const horizontalScroller = screen.getByTestId('file-pane-horizontal-scroll-left')

    Object.defineProperties(horizontalScroller, {
      clientWidth: { configurable: true, value: 100 },
      scrollWidth: { configurable: true, value: 300 },
      scrollLeft: { configurable: true, writable: true, value: 0 },
    })
    Object.defineProperty(header, 'scrollLeft', {
      configurable: true,
      writable: true,
      value: 0,
    })

    fireEvent.wheel(scroller, { deltaX: 64 })

    expect(horizontalScroller.scrollLeft).toBe(64)
    expect(header.scrollLeft).toBe(64)
  })

  it('keeps the header aligned with the pane body while horizontally scrolling off macOS', () => {
    seedPane({ entries: [entry('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const header = screen.getByTestId('file-pane-header-scroll-left')
    const scroller = screen.getByTestId('file-pane-scroll-left')
    expect(screen.queryByTestId('file-pane-horizontal-scroll-left')).not.toBeInTheDocument()
    expect(scroller).toHaveClass('overflow-x-auto', 'overflow-y-auto')

    Object.defineProperty(header, 'scrollLeft', {
      configurable: true,
      writable: true,
      value: 0,
    })

    fireEvent.scroll(scroller, { target: { scrollTop: 0, scrollLeft: 128 } })

    expect(header.scrollLeft).toBe(128)
  })

  it('renders permission denied for an access error', () => {
    seedPane({ error: 'Access is denied' })
    render(<FilePane paneId="left" />)
    expect(screen.getByRole('alert', { name: 'Permission denied' })).toBeInTheDocument()
  })

  it('opens a folder in a new tab via middle-click', async () => {
    const user = userEvent.setup()
    ipc.override('list_dir', (payload) => ({ path: payload.path, entries: [] }))
    ipc.override('set_tab_watch', () => undefined)
    ipc.override('save_session', (payload) => payload.session)
    seedPane({ entries: [entry('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane'))
      .getAllByRole('row')
      .find((node) => node.textContent?.includes('Alpha'))
    if (!row) {
      throw new Error('row missing')
    }

    await user.pointer({ keys: '[MouseMiddle]', target: row })
    expect(useTabsStore.getState().panes.left.tabs.length).toBeGreaterThan(1)
  })

  it('ignores a rapid folder continuation but accepts a later macro invocation', () => {
    const originalNavigatePane = usePanesStore.getState().navigatePane
    const navigatePane = vi.fn(() => Promise.resolve())
    try {
      usePanesStore.setState({ navigatePane })
      seedPane({
        entries: [entry('Alpha')],
        focusedEntryId: 'Alpha',
      })

      const view = render(<FilePane paneId="left" />)
      doubleClick(screen.getByRole('row', { name: /Alpha/ }), 2, 100)

      act(() => {
        usePanesStore.setState((state) => ({
          panes: {
            ...state.panes,
            left: {
              ...state.panes.left,
              path: 'C:\\root\\Alpha',
              entries: [entry('Alpha')],
              focusedEntryId: 'Alpha',
            },
          },
        }))
      })
      view.rerender(<FilePane paneId="left" />)

      const row = screen.getByRole('row', { name: /Alpha/ })
      doubleClick(row, 4, 150)
      expect(navigatePane).toHaveBeenCalledOnce()
      expect(navigatePane).toHaveBeenCalledWith('left', 'C:\\root\\Alpha')

      doubleClick(row, 6, 250)
      expect(navigatePane).toHaveBeenCalledTimes(2)
    } finally {
      act(() => {
        usePanesStore.setState({ navigatePane: originalNavigatePane })
      })
    }
  })

  it('restores history scroll after returning from a folder too short to scroll', () => {
    const longEntries = Array.from({ length: 40 }, (_, index) => entry(`Item ${index}`))
    seedPane({
      path: 'C:\\root',
      entries: longEntries,
      scrollPositions: { 'C:\\root': 180 },
    })

    const view = render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    let canScroll = true
    let scrollTop = 180
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = canScroll ? value : 0
      },
    })

    act(() => {
      canScroll = false
      usePanesStore.setState((state) => ({
        panes: {
          ...state.panes,
          left: {
            ...state.panes.left,
            path: 'C:\\root\\short',
            entries: [entry('Only child')],
            scrollPositions: { 'C:\\root': 180, 'C:\\root\\short': 0 },
          },
        },
      }))
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(0)

    act(() => {
      usePanesStore.setState((state) => ({
        panes: {
          ...state.panes,
          left: {
            ...state.panes.left,
            path: 'C:\\root',
            entries: [entry('Only child')],
            scrollPositions: { 'C:\\root': 180, 'C:\\root\\short': 0 },
          },
        },
      }))
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(0)

    act(() => {
      canScroll = true
      usePanesStore.setState((state) => ({
        panes: {
          ...state.panes,
          left: {
            ...state.panes.left,
            entries: longEntries,
          },
        },
      }))
      view.rerender(<FilePane paneId="left" />)
    })

    expect(scroller.scrollTop).toBe(180)
  })

  it('stops forcing an unreachable saved scroll position once the folder has permanently shrunk (regression)', () => {
    // Simulates returning to a path whose saved scrollTop (from a previous,
    // larger visit) can no longer be reached because the folder shrank while
    // the user was away. A real WebView clamps `scrollTop` short of the
    // assigned value in that case (and can also round a fractional target
    // read back through `document.documentElement.zoom` scaling) — jsdom
    // does neither, so this test stubs `scrollTop`/`scrollHeight`/
    // `clientHeight` on the scroll container to model the clamp.
    const longEntries = Array.from({ length: 40 }, (_, index) => entry(`Item ${index}`))
    seedPane({
      path: 'C:\\root',
      entries: longEntries,
      scrollPositions: { 'C:\\root\\shrunk': 500 },
    })

    const view = render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    const maxScrollTop = 50
    let scrollTop = 0
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.min(value, maxScrollTop)
      },
    })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 100 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 100 })

    // Switch to the shrunk path. The very first evaluation of a fresh restore
    // always gets one full attempt — the effect can't yet tell whether
    // `totalHeight` is about to grow — so the unreachable target (500, way
    // past the 50px clamp ceiling) is not yet treated as permanent.
    act(() => {
      usePanesStore.setState((state) => ({
        panes: {
          ...state.panes,
          left: {
            ...state.panes.left,
            path: 'C:\\root\\shrunk',
            entries: [entry('OnlyItem')],
          },
        },
      }))
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(maxScrollTop)

    // A second same-path re-render (e.g. a fs-watch patch touching the entry
    // count) confirms the target is genuinely unreachable, so the pending
    // restore is abandoned instead of retrying forever.
    act(() => {
      usePanesStore.setState((state) => ({
        panes: {
          ...state.panes,
          left: { ...state.panes.left, entries: [entry('OnlyItem'), entry('SecondItem')] },
        },
      }))
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(maxScrollTop)

    // The user then scrolls to a new live position...
    fireEvent.scroll(scroller, { target: { scrollTop: 20 } })
    expect(scroller.scrollTop).toBe(20)

    // ...and a further same-path re-render (another entry-count change) must
    // leave that live position alone rather than re-forcing the stale,
    // unreachable saved target back onto the container — the exact bug this
    // hardening fixes.
    act(() => {
      usePanesStore.setState((state) => ({
        panes: {
          ...state.panes,
          left: {
            ...state.panes.left,
            entries: [entry('OnlyItem'), entry('SecondItem'), entry('ThirdItem')],
          },
        },
      }))
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(20)
  })

  it('does not write to the store on scroll, but persists the live position on path change', () => {
    const originalSetScrollPosition = usePanesStore.getState().setScrollPosition
    const setScrollPosition = vi.fn(originalSetScrollPosition)
    act(() => {
      usePanesStore.setState({ setScrollPosition })
    })

    try {
      seedPane({ path: 'C:\\root', entries: [entry('Alpha')], scrollPositions: {} })
      render(<FilePane paneId="left" />)
      const scroller = screen.getByTestId('file-pane-scroll-left')

      fireEvent.scroll(scroller, { target: { scrollTop: 240 } })
      // A scroll event only updates the internal ref — no store write, so no
      // re-render of anything subscribed to `panes` is triggered.
      expect(setScrollPosition).not.toHaveBeenCalled()

      act(() => {
        usePanesStore.setState((state) => ({
          panes: {
            ...state.panes,
            left: { ...state.panes.left, path: 'C:\\root\\child', entries: [] },
          },
        }))
      })

      expect(setScrollPosition).toHaveBeenCalledWith('left', 'C:\\root', 240)
    } finally {
      act(() => {
        usePanesStore.setState({ setScrollPosition: originalSetScrollPosition })
      })
    }
  })

  it('does not reset the live scroll position when the entry count changes on the same path (regression)', () => {
    // Simulates a background fs-watch patch adding/removing entries while the
    // user is scrolled mid-list on the same path. Before the fix, the layout
    // effect unconditionally reapplied the *stale* saved scroll position
    // (from whenever `setScrollPosition` last ran) on every re-run, including
    // one triggered only by `totalHeight` changing due to the new entry count
    // — clobbering the user's current scroll position even though the path
    // never changed.
    const longEntries = Array.from({ length: 40 }, (_, index) => entry(`Item ${index}`))
    seedPane({ path: 'C:\\root', entries: longEntries, scrollPositions: {} })

    const view = render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    fireEvent.scroll(scroller, { target: { scrollTop: 300 } })
    expect(scroller.scrollTop).toBe(300)

    act(() => {
      usePanesStore.setState((state) => ({
        panes: {
          ...state.panes,
          left: {
            ...state.panes.left,
            entries: [...longEntries, entry('Item 40'), entry('Item 41')],
          },
        },
      }))
      view.rerender(<FilePane paneId="left" />)
    })

    // Same path, only the entry count changed: the live scroll position must
    // be left alone, not reset to the (stale, unset) saved position.
    expect(scroller.scrollTop).toBe(300)
  })

  it('opens non-folder items with the OS default application on activation', async () => {
    const user = userEvent.setup()
    const openPath = vi.fn(() => undefined)
    ipc.override('open_path', openPath)
    seedPane({ entries: [entry('Report.txt', false)], focusedEntryId: 'Report.txt' })

    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Report\.txt/ })

    await user.dblClick(row)
    expect(openPath).toHaveBeenCalledWith({ path: 'C:\\root\\Report.txt' })
  })

  it('handles arrow navigation, Ctrl+R refresh, and Backspace', async () => {
    const user = userEvent.setup()
    const refreshSizes = vi.fn(() => Promise.resolve())
    const goUp = vi.fn(() => Promise.resolve())
    usePanesStore.setState({ refreshSizes, goUp })
    seedPane({ entries: [entry('Alpha'), entry('Beta')], focusedEntryId: 'Alpha' })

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

  it('lets the filter input keep Backspace instead of triggering go up', async () => {
    const user = userEvent.setup()
    const goUp = vi.fn(() => Promise.resolve())
    usePanesStore.setState({ goUp })
    seedPane({ entries: [entry('Alpha')], filterDraft: 'Media', filterApplied: 'Media' })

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
    ipc.override('list_dir', (payload) => {
      if (payload.path === 'C:\\root\\Beta') {
        return { path: payload.path, entries: [entry('Nested')] }
      }

      return { path: payload.path, entries: [entry('Alpha'), entry('Beta')] }
    })
    ipc.override('set_tab_watch', () => undefined)
    ipc.override('save_session', (payload) => payload.session)
    seedPane({
      path: 'C:\\root',
      entries: [entry('Alpha'), entry('Beta')],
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
      expect(usePanesStore.getState().panes.left.path).toBe('C:\\root\\Beta')
    })
    // Opening the folder returns focus to the pane shell so arrow keys keep working.
    expect(document.activeElement).toBe(screen.getByLabelText('Left pane'))
  })

  it('opens Search everywhere from the filter input and ignores pane keys while it is open', async () => {
    const user = userEvent.setup()
    seedPane({
      path: 'C:\\root',
      entries: [entry('Alpha'), entry('Beta')],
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
    ipc.override('list_dir', (payload) => ({ path: payload.path, entries: [entry('Alpha')] }))
    seedPane({
      path: 'C:\\root\\dir',
      entries: [entry('Alpha')],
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
    ipc.override('list_dir', (payload) => ({ path: payload.path, entries: [entry('Alpha')] }))
    seedPane({ entries: [entry('Alpha')], filterDraft: 'Me', filterApplied: 'Me' })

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

  it('renames inline instead of opening a modal', async () => {
    const rename = vi.fn((payload: { path: string; newName: string }) => ({
      ...entry(payload.newName, false),
      path: `C:\\root\\${payload.newName}`,
    }))
    ipc.override('rename_entry', rename)
    ipc.override('list_dir', (payload) => ({
      path: payload.path,
      entries: [entry('Reports', false)],
    }))
    ipc.override('set_tab_watch', () => undefined)
    ipc.override('save_session', (payload) => payload.session)
    seedPane({ path: 'C:\\root', entries: [entry('Alpha', false)], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)
    act(() => {
      executeCommand('rename', 'left', 'Alpha')
    })

    const input = await screen.findByRole('textbox', { name: 'Rename Alpha' })
    expect(screen.queryByRole('dialog', { name: 'Rename' })).not.toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'Reports' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(rename).toHaveBeenCalledWith({ path: 'C:\\root\\Alpha', newName: 'Reports' })
    })
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Rename Alpha' })).not.toBeInTheDocument()
    })
  })

  it('keeps pane keyboard focus after opening a folder with the mouse', async () => {
    const user = userEvent.setup()
    ipc.override('list_dir', (payload) => {
      if (payload.path === 'C:\\root\\Alpha') {
        return { path: payload.path, entries: [entry('Nested A'), entry('Nested B')] }
      }

      return { path: payload.path, entries: [entry('Alpha')] }
    })
    ipc.override('set_tab_watch', () => undefined)
    ipc.override('save_session', (payload) => payload.session)
    seedPane({ path: 'C:\\root', entries: [entry('Alpha')], focusedEntryId: 'Alpha' })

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
    ipc.override('list_dir', (payload) => {
      if (payload.path === 'C:\\root\\Alpha') {
        return { path: payload.path, entries: [entry('Nested A')] }
      }

      return { path: payload.path, entries: [entry('Alpha'), entry('Beta')] }
    })
    ipc.override('set_tab_watch', () => undefined)
    ipc.override('save_session', (payload) => payload.session)
    seedPane({
      path: 'C:\\root',
      entries: [entry('Alpha'), entry('Beta')],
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
      await usePanesStore.getState().navigatePane('left', 'C:\\root')
    })

    expect(usePanesStore.getState().panes.left.focusedEntryId).toBe('Alpha')
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Alpha'])
    const alphaRow = await within(pane).findByRole('row', { name: /Alpha/ })
    expect(alphaRow.className).toContain('bg-light-tint dark:bg-dark-tint')
  })

  it('moves DOM focus into a pane when a tab is opened into it via openTabFromPath', async () => {
    ipc.override('list_dir', (payload) => ({ path: payload.path, entries: [entry('Alpha')] }))
    ipc.override('set_tab_watch', () => undefined)
    ipc.override('save_session', (payload) => payload.session)

    render(
      <>
        <FilePane paneId="left" />
        <FilePane paneId="right" />
      </>,
    )

    const rightPane = screen.getByLabelText('Right pane')
    expect(document.activeElement).not.toBe(rightPane)

    await act(async () => {
      await usePanesStore.getState().openTabFromPath('right', 'C:\\root')
    })

    expect(document.activeElement).toBe(rightPane)
    expect(usePanesStore.getState().activePaneId).toBe('right')
  })

  it('requires confirmation before cross-pane transfers from F5 and F6 start', async () => {
    const user = userEvent.setup()
    const startSpy = vi.fn(() => 'op-1')
    ipc.override('start_op', startSpy)
    usePanesStore.setState((state) => ({
      panes: {
        ...state.panes,
        left: {
          ...state.panes.left,
          path: 'C:\\root',
          entries: [entry('Alpha', false)],
          focusedEntryId: 'Alpha',
        },
        right: {
          ...state.panes.right,
          path: 'D:\\dest',
        },
      },
    }))

    render(
      <>
        <FilePane paneId="left" />
        <ActionDialog />
      </>,
    )
    screen.getByLabelText('Left pane').focus()

    await user.keyboard('{F5}')
    const copyDialog = screen.getByRole('dialog', { name: 'Confirm copy' })
    expect(copyDialog).toBeInTheDocument()
    expect(within(copyDialog).getByText('C:\\root')).toBeInTheDocument()
    expect(within(copyDialog).getByText('D:\\dest')).toBeInTheDocument()
    expect(within(copyDialog).getByText('Alpha · 10 B')).toBeInTheDocument()
    expect(startSpy).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Copy' }))

    expect(startSpy).toHaveBeenNthCalledWith(1, {
      kind: 'copy',
      destinationDir: 'D:\\dest',
      items: [{ sourcePath: 'C:\\root\\Alpha', name: 'Alpha', sizeBytes: 10 }],
    })

    screen.getByLabelText('Left pane').focus()
    await user.keyboard('{F6}')
    expect(screen.getByRole('dialog', { name: 'Confirm move' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Move' }))

    expect(startSpy).toHaveBeenNthCalledWith(2, {
      kind: 'move',
      destinationDir: 'D:\\dest',
      items: [{ sourcePath: 'C:\\root\\Alpha', name: 'Alpha', sizeBytes: 10 }],
    })
  })

  it('dispatches a focused-pane command only once when a global window fallback is also active', async () => {
    const user = userEvent.setup()
    const startSpy = vi.fn(() => 'op-1')
    ipc.override('start_op', startSpy)
    useClipboardStore
      .getState()
      .setClipboard({ mode: 'copy', sourcePaneId: 'left', entries: [entry('Alpha', false)] })
    seedPane({ entries: [entry('Alpha', false)], focusedEntryId: 'Alpha' })

    // Mimic App.tsx's global window keydown fallback, which also resolves and
    // dispatches commands. The pane must stop propagation so this never fires a
    // second paste for one Ctrl+V (the duplicate-queue-entry regression).
    const fallback = (event: KeyboardEvent) => {
      const commandId = resolveCommandForEvent(event, useKeymapStore.getState().bindings)
      if (commandId) {
        executeCommand(commandId, 'left')
      }
    }
    window.addEventListener('keydown', fallback)

    try {
      render(<FilePane paneId="left" />)
      screen.getByLabelText('Left pane').focus()
      await user.keyboard('{Control>}v{/Control}')
      expect(startSpy).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('keydown', fallback)
    }
  })

  it('selects every entry with Command+A on macOS', () => {
    setPlatform('MacIntel')
    seedPane({ entries: [entry('Alpha', false), entry('Beta', false)], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)
    const pane = screen.getByLabelText('Left pane')
    pane.focus()

    fireEvent.keyDown(pane, { key: 'a', metaKey: true })

    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Alpha', 'Beta'])
  })

  it('rubber-band selects rows the drag rectangle overlaps, showing the marquee while dragging', () => {
    seedPane({
      path: 'C:\\',
      entries: [entry('Alpha', false), entry('Beta', false), entry('Gamma', false)],
    })

    render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    expect(screen.queryByTestId('marquee-selection')).not.toBeInTheDocument()

    fireEvent.mouseDown(scroller, { button: 0, clientX: 10, clientY: 5 })
    fireEvent.mouseMove(document, { clientX: 10, clientY: 65 })

    expect(screen.getByTestId('marquee-selection')).toBeInTheDocument()
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
    ])

    fireEvent.mouseUp(document)

    expect(screen.queryByTestId('marquee-selection')).not.toBeInTheDocument()
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
    ])
  })

  it('draws and applies the marquee in unzoomed pane coordinates while app zoom is active', () => {
    seedPane({
      path: 'C:\\',
      entries: [
        entry('Alpha', false),
        entry('Beta', false),
        entry('Gamma', false),
        entry('Delta', false),
      ],
    })

    render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')
    scroller.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: 150, y: 30, width: 600, height: 300 })
    document.documentElement.style.setProperty('zoom', '1.5')

    try {
      fireEvent.mouseDown(scroller, { button: 0, clientX: 180, clientY: 45 })
      fireEvent.mouseMove(document, { clientX: 240, clientY: 135 })

      const marquee = screen.getByTestId('marquee-selection')
      expect(marquee).toHaveStyle({
        left: '20px',
        top: '10px',
        width: '40px',
        height: '60px',
      })
      expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([
        'Alpha',
        'Beta',
        'Gamma',
      ])
    } finally {
      fireEvent.mouseUp(document)
      document.documentElement.style.removeProperty('zoom')
    }
  })

  it('intersects only the graphical icon tile under a marquee instead of selecting its entire visual row', async () => {
    const getBoundingClientRect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 640, height: 480 }))
    const computedWidth = mockComputedWidth(640)
    try {
      act(() => {
        useTabsStore.getState().patchActiveTab('left', { viewMode: 'icons' })
      })
      seedPane({
        path: 'C:\\',
        entries: [entry('Alpha', false), entry('Beta', false), entry('Gamma', false)],
      })

      render(<FilePane paneId="left" />)
      const grid = await screen.findByRole('grid', { name: 'Icons for C:\\' })
      await waitFor(() => expect(grid).toHaveAttribute('aria-colcount', '3'))

      // x=215 is the inter-column gap; the drag then overlaps only Beta's
      // second-column tile, never the neighbouring cards in the same row.
      fireEvent.mouseDown(grid, { button: 0, clientX: 215, clientY: 3 })
      fireEvent.mouseMove(document, { clientX: 300, clientY: 50 })

      expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Beta'])
    } finally {
      fireEvent.mouseUp(document)
      getBoundingClientRect.mockRestore()
      computedWidth.mockRestore()
    }
  })

  it('intersects thumbnail cards by their virtual grid row rather than Details row height', async () => {
    const getBoundingClientRect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 640, height: 480 }))
    const computedWidth = mockComputedWidth(640)
    try {
      act(() => {
        useTabsStore.getState().patchActiveTab('left', { viewMode: 'thumbnails' })
      })
      seedPane({
        path: 'C:\\',
        entries: [
          entry('Alpha', false),
          entry('Beta', false),
          entry('Gamma', false),
          entry('Delta', false),
          entry('Epsilon', false),
          entry('Zeta', false),
        ],
      })

      render(<FilePane paneId="left" />)
      const grid = await screen.findByRole('grid', { name: 'Large thumbnails for C:\\' })
      await waitFor(() => expect(grid).toHaveAttribute('aria-colcount', '3'))

      // The second visual row starts at 228px. Starting in its padding and
      // ending inside column two selects Epsilon alone, even though Details'
      // 30px rows would map this y-coordinate to a different entry.
      fireEvent.mouseDown(grid, { button: 0, clientX: 215, clientY: 231 })
      fireEvent.mouseMove(document, { clientX: 300, clientY: 300 })

      expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Epsilon'])
    } finally {
      fireEvent.mouseUp(document)
      getBoundingClientRect.mockRestore()
      computedWidth.mockRestore()
    }
  })

  it('unions a Ctrl-drag marquee with the pre-existing selection instead of replacing it', () => {
    seedPane({
      path: 'C:\\',
      entries: [entry('Alpha', false), entry('Beta', false), entry('Gamma', false)],
    })
    useSelectionStore
      .getState()
      .setSelection('left', { selectedIds: ['Alpha'], anchorId: 'Alpha', focusedId: 'Alpha' })

    render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    // Drag over Gamma only (row 2, y in [60, 90)); Alpha (pre-selected) is
    // outside the rectangle and must survive because Ctrl was held.
    fireEvent.mouseDown(scroller, { button: 0, ctrlKey: true, clientX: 10, clientY: 65 })
    fireEvent.mouseMove(document, { ctrlKey: true, clientX: 10, clientY: 85 })
    fireEvent.mouseUp(document)

    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Alpha', 'Gamma'])
  })

  it('clears the selection on a plain background click that does not drag', () => {
    seedPane({
      path: 'C:\\root',
      entries: [entry('Alpha', false), entry('Beta', false)],
    })
    useSelectionStore
      .getState()
      .setSelection('left', { selectedIds: ['Alpha'], anchorId: 'Alpha', focusedId: 'Alpha' })

    render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    fireEvent.mouseDown(scroller, { button: 0, clientX: 10, clientY: 5 })
    fireEvent.mouseUp(document)

    expect(screen.queryByTestId('marquee-selection')).not.toBeInTheDocument()
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([])
  })

  it('ignores a marquee drag started on a row so normal row click-selection still applies', () => {
    seedPane({
      path: 'C:\\root',
      entries: [entry('Alpha', false), entry('Beta', false)],
    })

    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })

    fireEvent.mouseDown(row, { button: 0, clientX: 10, clientY: 5 })
    fireEvent.mouseMove(document, { clientX: 10, clientY: 65 })

    expect(screen.queryByTestId('marquee-selection')).not.toBeInTheDocument()
  })

  it('suppresses pane shortcuts while an app-modal dialog is open', async () => {
    const user = userEvent.setup()
    const refreshSizes = vi.fn(() => Promise.resolve())
    usePanesStore.setState({ refreshSizes })
    seedPane({ entries: [entry('Alpha')], focusedEntryId: 'Alpha' })
    useActionDialogStore.getState().open({
      kind: 'delete',
      paneId: 'left',
      targets: [{ id: 'Alpha', name: 'Alpha', path: 'C:\\root\\Alpha' }],
    })

    render(<FilePane paneId="left" />)
    screen.getByLabelText('Left pane').focus()
    await user.keyboard('{Control>}r{/Control}')

    expect(refreshSizes).not.toHaveBeenCalled()
  })

  it('dims rows whose paths are currently cut in the app clipboard', () => {
    useClipboardStore
      .getState()
      .setClipboard({ mode: 'move', sourcePaneId: 'left', entries: [entry('Alpha', false)] })
    seedPane({ entries: [entry('Alpha', false), entry('Beta', false)], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const cutRow = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    const normalRow = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Beta/ })

    // Cut items fade their cells, not the row (and its selection fill).
    expect(cutRow).not.toHaveClass('opacity-50')
    expect(cutRow.querySelectorAll('.opacity-50').length).toBeGreaterThan(0)
    expect(normalRow.querySelector('.opacity-50')).toBeNull()
  })

  it('requests native enrichment for the selected filesystem row without disturbing selection semantics', async () => {
    const user = userEvent.setup()
    const loadNativeMenu = vi.fn((payload: LoadNativeMenuRequest) => ({
      requestId: payload.requestId,
      items: [],
    }))
    ipc.override('load_native_menu', loadNativeMenu)
    seedPane({
      path: 'C:\\root',
      entries: [entry('Alpha', false), entry('Beta')],
      focusedEntryId: 'Beta',
    })
    useSelectionStore
      .getState()
      .setSelection('left', { selectedIds: ['Beta'], anchorId: 'Beta', focusedId: 'Beta' })

    render(
      <>
        <FilePane paneId="left" />
        <ContextMenu />
      </>,
    )

    await user.pointer({
      keys: '[MouseRight]',
      target: within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ }),
    })

    await waitFor(() => {
      expect(loadNativeMenu).toHaveBeenCalledTimes(1)
    })
    expect(loadNativeMenu).toHaveBeenCalledWith({
      requestId: expect.any(String),
      targetKind: 'file',
      targetPath: 'C:\\root\\Alpha',
      folderPath: 'C:\\root',
      selectedPaths: ['C:\\root\\Alpha'],
    })
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Alpha'])
  })
})

describe('FilePane visible-row icon requests', () => {
  it('requests icons for visible, iconless files only, debounced', async () => {
    const requestIcons = vi.fn(() => undefined)
    ipc.override('request_icons', requestIcons)
    seedPane({
      path: 'C:\\root',
      entries: [entry('Alpha'), entry('installer.exe', false), entry('readme.txt', false)],
    })

    render(<FilePane paneId="left" />)

    await waitFor(() => {
      expect(requestIcons).toHaveBeenCalledWith({
        paths: ['C:\\root\\installer.exe', 'C:\\root\\readme.txt'],
      })
    })
    expect(requestIcons).toHaveBeenCalledTimes(1)
  })

  it('does not loop forever requesting icons that resolve to null (regression)', async () => {
    // Applying a null-icon result replaces the pane's `entries` array, which
    // re-fires the visible-window effect. Without permanent per-path
    // resolution tracking, that re-fire would re-request the same files
    // forever for any folder mostly made of non-native-icon files.
    const requestIcons = vi.fn(() => undefined)
    ipc.override('request_icons', requestIcons)
    seedPane({
      path: 'C:\\root',
      entries: [entry('readme.txt', false)],
    })

    render(<FilePane paneId="left" />)

    await waitFor(() => {
      expect(requestIcons).toHaveBeenCalledTimes(1)
    })
    vi.useFakeTimers()

    act(() => {
      usePanesStore
        .getState()
        .applyIconStates([{ path: 'C:\\root\\readme.txt', iconDataUrl: null }])
    })
    await act(() => vi.advanceTimersByTimeAsync(VISIBLE_RANGE_REQUEST_DEBOUNCE_MS))

    expect(requestIcons).toHaveBeenCalledTimes(1)
  })
})

describe('FilePane visible-row native-menu warming', () => {
  it('fires one batched warm request for the distinct un-warmed visible types on folder open', async () => {
    const warm = vi.fn<(payload: WarmNativeMenusRequest) => void>(() => undefined)
    ipc.override('warm_native_menus', warm)
    seedPane({
      path: 'C:\\root',
      entries: [entry('a.pdf', false), entry('b.pdf', false), entry('Documents', true)],
    })

    render(<FilePane paneId="left" />)

    await waitFor(() => {
      expect(warm).toHaveBeenCalledTimes(1)
    })
    const payload = warm.mock.calls[0]?.[0]
    expect(payload?.requests).toHaveLength(2)
    expect(payload?.requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ targetKind: 'file', selectedPaths: ['C:\\root\\a.pdf'] }),
        expect.objectContaining({ targetKind: 'folder', selectedPaths: ['C:\\root\\Documents'] }),
      ]),
    )
  })

  it('warms only newly revealed types on a visible-range update and never re-warms seen types', async () => {
    const warm = vi.fn<(payload: WarmNativeMenusRequest) => void>(() => undefined)
    ipc.override('warm_native_menus', warm)
    seedPane({
      path: 'C:\\root',
      entries: [entry('a.pdf', false), entry('b.pdf', false)],
    })

    const view = render(<FilePane paneId="left" />)

    await waitFor(() => {
      expect(warm).toHaveBeenCalledTimes(1)
    })
    expect(warm.mock.calls[0]?.[0]?.requests).toEqual([
      expect.objectContaining({ targetKind: 'file', selectedPaths: ['C:\\root\\a.pdf'] }),
    ])

    warm.mockClear()

    // Reveal a new type (a folder) alongside the already-warmed pdf files.
    act(() => {
      usePanesStore.setState((state) => ({
        panes: {
          ...state.panes,
          left: {
            ...state.panes.left,
            entries: [entry('a.pdf', false), entry('b.pdf', false), entry('Documents', true)],
          },
        },
      }))
    })
    view.rerender(<FilePane paneId="left" />)

    await waitFor(() => {
      expect(warm).toHaveBeenCalledTimes(1)
    })
    expect(warm.mock.calls[0]?.[0]?.requests).toEqual([
      expect.objectContaining({ targetKind: 'folder', selectedPaths: ['C:\\root\\Documents'] }),
    ])

    warm.mockClear()
    vi.useFakeTimers()

    view.rerender(<FilePane paneId="left" />)
    await act(() => vi.advanceTimersByTimeAsync(VISIBLE_RANGE_REQUEST_DEBOUNCE_MS))

    expect(warm).not.toHaveBeenCalled()
  })
})
