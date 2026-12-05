import { act, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { FilePane } from '@/components/pane/FilePane'
import { usePanesStore } from '@/stores/panes-store'
import { testRootFolder } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT } from '@/tests/utils/fixture-constants'
import { stubStoreAction } from '@/tests/utils/stores'
import { resetFilePaneTestStores, restoreRealTimers, seedPane } from './file-pane-helpers'

const LOADING_SKELETON_DELAY_MS = 1000
const BEFORE_LOADING_SKELETON_MS = 200

describe('FilePane loading, empty and error states', () => {
  beforeEach(() => {
    resetFilePaneTestStores()
  })

  afterEach(() => {
    restoreRealTimers()
  })

  it('renders the loading skeleton only after loading persists past the delay', () => {
    vi.useFakeTimers()
    seedPane({ loading: true })
    render(<FilePane paneId="left" />)

    // Suppressed initially to avoid a flash on fast loads.
    expect(screen.queryByRole('status', { name: 'Loading folder' })).not.toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(LOADING_SKELETON_DELAY_MS)
    })

    expect(screen.getByRole('status', { name: 'Loading folder' })).toBeInTheDocument()
  })

  it('does not flash the loading skeleton when a load resolves quickly', () => {
    vi.useFakeTimers()
    seedPane({ loading: true })
    const view = render(<FilePane paneId="left" />)

    act(() => {
      vi.advanceTimersByTime(BEFORE_LOADING_SKELETON_MS)
    })
    // Loading finishes before the delay elapses.
    act(() => {
      seedPane({ loading: false })
      view.rerender(<FilePane paneId="left" />)
    })

    act(() => {
      vi.advanceTimersByTime(LOADING_SKELETON_DELAY_MS)
    })

    expect(screen.queryByRole('status', { name: 'Loading folder' })).not.toBeInTheDocument()
  })

  it('renders the empty state at a root with no parent', () => {
    seedPane({ path: 'C:\\', entries: [] })
    render(<FilePane paneId="left" />)
    expect(screen.getByText('This folder is empty')).toBeInTheDocument()
    expect(screen.queryByRole('row', { name: 'Go to parent folder' })).not.toBeInTheDocument()
  })

  it('keeps unknown item counts rendered as an em dash', () => {
    seedPane({ entries: [testRootFolder('Alpha')] })
    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    expect(
      within(row)
        .getAllByText('—')
        .map((cell) => cell.textContent),
    ).toEqual(['—', '—', '—'])
  })

  it('shows explicit items-sort pending feedback without changing row placeholders', () => {
    seedPane({
      sortKey: 'items',
      sortDirection: 'desc',
      itemsSortStatus: 'counting',
      entries: [testRootFolder('Alpha')],
    })

    render(<FilePane paneId="left" />)

    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    expect(
      within(row)
        .getAllByText('—')
        .map((cell) => cell.textContent),
    ).toEqual(['—', '—', '—'])
    expect(screen.getByRole('button', { name: 'Items' })).toHaveAccessibleDescription(
      'Counting items. Current row order will update when counting finishes.',
    )
  })

  it('debounces visible-row item-count enrichment to the current viewport range', () => {
    vi.useFakeTimers()
    const requestVisibleItemCounts = vi.fn(() => Promise.resolve())
    onTestFinished(
      stubStoreAction(usePanesStore, 'requestVisibleItemCounts', requestVisibleItemCounts),
    )
    seedPane({
      path: TEST_ROOT,
      entries: [testRootFolder('Alpha'), testRootFolder('Beta'), testRootFolder('Gamma')],
    })

    render(<FilePane paneId="left" />)
    act(() => {
      vi.runOnlyPendingTimers()
    })

    expect(requestVisibleItemCounts.mock.calls).toEqual([
      [
        'left',
        {
          startIndex: 0,
          endIndex: 2,
          viewportCount: 3,
        },
      ],
    ])
  })

  it('does not spam visible-row count requests across unrelated rerenders', () => {
    vi.useFakeTimers()
    const requestVisibleItemCounts = vi.fn(() => Promise.resolve())
    onTestFinished(
      stubStoreAction(usePanesStore, 'requestVisibleItemCounts', requestVisibleItemCounts),
    )
    seedPane({
      path: TEST_ROOT,
      entries: [testRootFolder('Alpha'), testRootFolder('Beta')],
    })

    const view = render(<FilePane paneId="left" />)
    act(() => {
      usePanesStore.setState((state) => ({
        activePaneId: state.activePaneId === 'left' ? 'right' : 'left',
      }))
      view.rerender(<FilePane paneId="left" />)
      vi.runOnlyPendingTimers()
    })

    expect(requestVisibleItemCounts.mock.calls).toEqual([
      [
        'left',
        {
          startIndex: 0,
          endIndex: 1,
          viewportCount: 2,
        },
      ],
    ])
  })

  it('renders the error state', () => {
    seedPane({ error: 'Something broke' })
    render(<FilePane paneId="left" />)
    expect(screen.getByRole('alert')).toHaveTextContent('Something broke')
  })

  it('renders permission denied for an access error', () => {
    seedPane({ error: 'Access is denied' })
    render(<FilePane paneId="left" />)
    expect(screen.getByRole('alert', { name: 'Permission denied' })).toBeInTheDocument()
  })
})
