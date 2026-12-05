import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import { vi } from 'vitest'
import { GraphicalView, type GraphicalViewHandle } from '@/components/pane/GraphicalView'
import type { DirectoryEntry } from '@/lib/types/ipc'
import type { PaneState } from '@/types/pane'
import { createPane } from '@/stores/panes/pane-state'
import { mockGridViewport, type Restore } from '@/tests/utils/dom-stubs'
import { fileRowActions } from '@/tests/utils/file-row-actions'
import { fileEntry } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

const DEFAULT_ENTRY_COUNT = 10
const VIRTUALIZED_ENTRY_COUNT = 200
const MODE_SWITCH_ENTRY_COUNT = 20
const LAST_DEFAULT_ENTRY_INDEX = 9

function entries(count: number): DirectoryEntry[] {
  return Array.from({ length: count }, (_, index) =>
    fileEntry(windowsChildPath(TEST_ROOT, `Entry ${index}`), {
      id: `entry-${index}`,
      name: `Entry ${index}`,
      sizeBytes: index,
    }),
  )
}

function pane(
  items = entries(DEFAULT_ENTRY_COUNT),
  focusedEntryId: string | null = null,
): PaneState {
  return {
    ...createPane('left', 'Left', TEST_ROOT),
    entries: items,
    focusedEntryId: focusedEntryId,
  }
}

function renderView(overrides: Partial<React.ComponentProps<typeof GraphicalView>> = {}) {
  const onVisibleRangeChange = vi.fn()
  const onFocusEntry = vi.fn()
  return {
    onVisibleRangeChange,
    onFocusEntry,
    ...render(
      <GraphicalView
        pane={pane()}
        mode="icons"
        isActivePane
        selectedIds={new Set(['entry-1'])}
        cutEntryPaths={new Set()}
        dropTargetEntryId={null}
        rename={null}
        actions={fileRowActions()}
        onVisibleRangeChange={onVisibleRangeChange}
        onFocusEntry={onFocusEntry}
        {...overrides}
      />,
    ),
  }
}

const GRID_WIDTH = 640
const GRID_HEIGHT = 480
const NARROWER_THAN_ONE_CELL_WIDTH = 80

let restoreViewport: Restore = () => {}

describe('GraphicalView', () => {
  beforeEach(() => {
    restoreViewport = mockGridViewport(GRID_WIDTH, GRID_HEIGHT)
  })

  afterEach(() => {
    restoreViewport()
    vi.restoreAllMocks()
  })

  it('uses responsive grid columns and row-major accessibility positions without a Parent item', async () => {
    renderView()
    const grid = screen.getByRole('grid', { name: /Icons for/ })
    await waitFor(() => expect(grid).toHaveAttribute('aria-colcount', '3'))
    expect(screen.getByRole('gridcell', { name: 'Entry 0' })).toHaveAttribute('aria-rowindex', '1')
    expect(screen.getByRole('gridcell', { name: 'Entry 3' })).toHaveAttribute('aria-rowindex', '2')
    expect(screen.queryByText('Go to parent folder')).not.toBeInTheDocument()
  })

  it('falls back to one column when the pane is narrower than one complete cell', async () => {
    restoreViewport()
    restoreViewport = mockGridViewport(NARROWER_THAN_ONE_CELL_WIDTH, GRID_HEIGHT)
    renderView()
    await waitFor(() => expect(screen.getByRole('grid')).toHaveAttribute('aria-colcount', '1'))
  })

  it('bounds mounted cards to complete visible and overscanned visual rows and reports the entry range', async () => {
    const { onVisibleRangeChange } = renderView({ pane: pane(entries(VIRTUALIZED_ENTRY_COUNT)) })
    await waitFor(() => expect(onVisibleRangeChange).toHaveBeenCalled())
    const mountedLabels = screen
      .getAllByRole('gridcell')
      .map((cell) => cell.getAttribute('aria-label'))
    expect(mountedLabels).toContain('Entry 0')
    expect(mountedLabels).not.toContain(`Entry ${VIRTUALIZED_ENTRY_COUNT - 1}`)
    expect(onVisibleRangeChange.mock.calls.at(-1)?.[0].startIndex).toBe(0)
  })

  it('reports the true thumbnail viewport separately from two-row prefetch', async () => {
    const onThumbnailRangeChange = vi.fn()
    renderView({
      pane: pane(entries(VIRTUALIZED_ENTRY_COUNT)),
      mode: 'thumbnails',
      onThumbnailRangeChange: onThumbnailRangeChange,
    })
    await waitFor(() => expect(onThumbnailRangeChange).toHaveBeenCalled())
    expect(onThumbnailRangeChange.mock.calls.at(-1)?.[0]).toEqual({
      visibleStart: 0,
      visibleEnd: 8,
      prefetchStart: 0,
      prefetchEnd: 14,
      direction: 'stationary',
    })
  })

  it('invalidates fixed row measurements when the graphical mode changes', async () => {
    const view = renderView({ pane: pane(entries(MODE_SWITCH_ENTRY_COUNT)) })
    await waitFor(() =>
      expect(screen.getByRole('gridcell', { name: 'Entry 3' }).closest('[role="row"]')).toHaveStyle(
        {
          top: '60px',
        },
      ),
    )
    view.rerender(
      <GraphicalView
        pane={pane(entries(MODE_SWITCH_ENTRY_COUNT))}
        mode="thumbnails"
        isActivePane
        selectedIds={new Set()}
        cutEntryPaths={new Set()}
        dropTargetEntryId={null}
        rename={null}
        actions={fileRowActions()}
        onVisibleRangeChange={view.onVisibleRangeChange}
        onFocusEntry={view.onFocusEntry}
      />,
    )
    await waitFor(() =>
      expect(screen.getByRole('gridcell', { name: 'Entry 3' }).closest('[role="row"]')).toHaveStyle(
        {
          top: '204px',
        },
      ),
    )
  })

  it('moves focus through graphical keyboard geometry and exposes an imperative focused reveal API', async () => {
    const handle = createRef<GraphicalViewHandle>()
    const onKeyboardMove = vi.fn()
    const { onFocusEntry } = renderView({
      ref: handle,
      pane: pane(entries(DEFAULT_ENTRY_COUNT), 'entry-4'),
      onKeyboardMove: onKeyboardMove,
    })
    const grid = screen.getByRole('grid')
    await waitFor(() => expect(grid).toHaveAttribute('aria-colcount', '3'))
    fireEvent.keyDown(grid, { key: 'ArrowDown' })
    expect(onFocusEntry).toHaveBeenCalledWith('entry-7')
    expect(onKeyboardMove).toHaveBeenCalledWith('entry-7', 'down')
    expect(handle.current?.getVisibleRowCount()).toBeGreaterThanOrEqual(1)
    expect(() => handle.current?.scrollToEntry(LAST_DEFAULT_ENTRY_INDEX)).not.toThrow()
  })
})
