import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { vi } from 'vitest'
import { DetailsView } from '@/components/pane/DetailsView'
import type { DirectoryEntry } from '@/lib/types/ipc'
import { usePanesStore } from '@/stores/panes-store'
import type { PaneState } from '@/types/pane'
import { requireHtmlElement } from '@/tests/utils/assertions'
import { fileRowActions } from '@/tests/utils/file-row-actions'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { resetAppStores } from '@/tests/utils/stores'

const ENTRY_DATES = { modifiedAt: '2026-06-20T14:05:09Z', createdAt: '2026-06-01T09:00:00Z' }
const FOLDER_ITEM_COUNT = 3
const FOLDER_INDEX = 0
const FALLBACK_ENTRY_COUNT = 200
const FALLBACK_VISIBLE_ENTRIES = 29
const HORIZONTAL_SCROLL_PX = 48
const DOUBLE_CLICK_DETAIL = 2

function entry(index: number): DirectoryEntry {
  const path = windowsChildPath(TEST_ROOT, `Entry ${index}.txt`)
  const identity = { id: `entry-${index}`, ...ENTRY_DATES }
  if (index === FOLDER_INDEX) {
    return directoryEntry(path, { ...identity, itemCount: FOLDER_ITEM_COUNT })
  }
  return fileEntry(path, { ...identity, sizeBytes: index, typeLabel: 'TXT file' })
}

function pane(entries: DirectoryEntry[] = [entry(0), entry(1)]): PaneState {
  return {
    ...usePanesStore.getState().panes.left,
    path: TEST_ROOT,
    entries: entries,
    focusedEntryId: null,
  }
}

function renderDetails(overrides: Partial<ComponentProps<typeof DetailsView>> = {}) {
  const onVisibleRangeChange = vi.fn()
  return {
    onVisibleRangeChange,
    ...render(
      <DetailsView
        pane={pane()}
        isActivePane
        hasParent
        selectedIds={new Set()}
        cutEntryPaths={new Set()}
        dropTargetEntryId={null}
        isPaneDropTarget={false}
        rename={null}
        actions={fileRowActions()}
        usesDetachedMacScrollbars={false}
        marqueeRect={null}
        onVisibleRangeChange={onVisibleRangeChange}
        onContainerMouseDown={vi.fn()}
        onScroll={vi.fn()}
        onContainerContextMenu={vi.fn()}
        onPaneDragOver={vi.fn()}
        onPaneDragLeave={vi.fn()}
        onPaneDrop={vi.fn()}
        onParentFocus={vi.fn()}
        onParentActivate={vi.fn()}
        {...overrides}
      />,
    ),
  }
}

beforeEach(() => {
  resetAppStores()
})

describe('DetailsView', () => {
  it('renders the existing header, parent row, and directory rows', () => {
    renderDetails()

    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    expect(screen.getByRole('row', { name: 'Go to parent folder' })).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Entry 0.txt/ })).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Entry 1.txt/ })).toBeInTheDocument()
  })

  it('keeps the unmeasured virtualized fallback bounded and reports entry-only visible ranges', async () => {
    const entries = Array.from({ length: FALLBACK_ENTRY_COUNT }, (_, index) => entry(index))
    const { onVisibleRangeChange } = renderDetails({ pane: pane(entries) })

    const expectedRowNames = [
      'Go to parent folder',
      ...Array.from({ length: FALLBACK_VISIBLE_ENTRIES }, (_, index) => `Entry ${index}.txt`),
    ]
    expect(
      screen.getAllByRole('row').map((row) => row.getAttribute('aria-label') ?? row.textContent),
    ).toEqual(expectedRowNames.map((name) => expect.stringContaining(name)))
    await waitFor(() => expect(onVisibleRangeChange).toHaveBeenCalled())
    expect(onVisibleRangeChange.mock.calls.at(-1)).toEqual([
      { startIndex: 0, endIndex: 28, viewportCount: 29 },
    ])
  })

  it('synchronizes detached horizontal columns and exposes the horizontal scrollbar', () => {
    renderDetails({ usesDetachedMacScrollbars: true })

    const header = screen.getByTestId('file-pane-header-scroll-left')
    const content = requireHtmlElement(
      screen.getByTestId('file-pane-scroll-left').firstElementChild,
      'details view content',
    )
    const horizontalScroll = screen.getByTestId('file-pane-horizontal-scroll-left')
    fireEvent.scroll(horizontalScroll, { target: { scrollLeft: HORIZONTAL_SCROLL_PX } })

    expect(header.scrollLeft).toBe(HORIZONTAL_SCROLL_PX)
    expect(content.style.transform).toBe('translateX(-48px)')
  })

  it('forwards row actions through the supplied stable dispatcher', () => {
    const onClick = vi.fn()
    const onContextMenu = vi.fn()
    const onActivate = vi.fn()
    const stableActions = fileRowActions({ onClick, onContextMenu, onActivate })
    const { rerender } = renderDetails({ actions: stableActions })
    const row = screen.getByRole('row', { name: /Entry 1.txt/ })

    fireEvent.click(row)
    fireEvent.contextMenu(row)
    fireEvent.doubleClick(row, { detail: DOUBLE_CLICK_DETAIL })
    expect(onClick.mock.calls[0][0]).toBe('entry-1')
    expect(onContextMenu.mock.calls[0][0]).toBe('entry-1')
    expect(onActivate.mock.calls[0][0]).toBe('entry-1')
    expect(onActivate.mock.calls[0][1]).toBe(DOUBLE_CLICK_DETAIL)
    expect(onActivate.mock.calls[0][2]).toEqual(expect.any(Number))

    rerender(
      <DetailsView
        pane={pane([entry(0), entry(1)])}
        isActivePane
        hasParent
        selectedIds={new Set()}
        cutEntryPaths={new Set()}
        dropTargetEntryId={null}
        isPaneDropTarget={false}
        rename={null}
        actions={stableActions}
        usesDetachedMacScrollbars={false}
        marqueeRect={null}
        onVisibleRangeChange={vi.fn()}
        onContainerMouseDown={vi.fn()}
        onScroll={vi.fn()}
        onContainerContextMenu={vi.fn()}
        onPaneDragOver={vi.fn()}
        onPaneDragLeave={vi.fn()}
        onPaneDrop={vi.fn()}
        onParentFocus={vi.fn()}
        onParentActivate={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('row', { name: /Entry 1.txt/ }))
    expect(onClick.mock.calls.map(([entryId]) => entryId)).toEqual(['entry-1', 'entry-1'])
  })
})
