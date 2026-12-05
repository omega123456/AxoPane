import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, vi, onTestFinished } from 'vitest'
import { HeaderRow, columnFlexStyle, paneContentWidth } from '@/components/pane/HeaderRow'
import { TRASH_PATH } from '@/lib/trash'
import { usePanesStore } from '@/stores/panes-store'
import { defaultColumnWidths, useLayoutStore } from '@/stores/layout-store'
import { stubStoreAction, resetAppStores } from '@/tests/utils/stores'

beforeEach(() => {
  resetAppStores()
})

describe('HeaderRow items sort pending state', () => {
  it('keeps the Items header interactive and exposes pending sort guidance', async () => {
    const user = userEvent.setup()
    const setSort = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'setSort', setSort))
    const pane = {
      ...usePanesStore.getState().panes.left,
      sortKey: 'items' as const,
      sortDirection: 'desc' as const,
      itemsSortStatus: 'counting' as const,
    }

    render(<HeaderRow pane={pane} />)

    const header = screen.getByRole('button', { name: 'Items' })
    const columnHeader = screen.getByRole('columnheader', { name: 'Items' })
    expect(columnHeader).toHaveAttribute('aria-sort', 'descending')
    expect(header).toHaveAccessibleDescription(
      'Counting items. Current row order will update when counting finishes.',
    )

    await user.click(header)
    expect(setSort).toHaveBeenCalledWith('left', 'items')
  })
})

describe('HeaderRow keyboard column resize', () => {
  it('narrows and widens a column with the arrow keys on its separator', async () => {
    const user = userEvent.setup()
    render(<HeaderRow pane={usePanesStore.getState().panes.left} />)

    const separator = screen.getByRole('separator', { name: 'Resize Type column' })
    separator.focus()
    await user.keyboard('{ArrowRight}')
    const widened = useLayoutStore.getState().columnWidths.type
    expect(widened).toBeGreaterThan(defaultColumnWidths.type)
    await user.keyboard('{ArrowLeft}')
    expect(useLayoutStore.getState().columnWidths.type).toBe(defaultColumnWidths.type)
  })
})

describe('HeaderRow', () => {
  it('marks the active sort column and triggers setSort', async () => {
    const user = userEvent.setup()
    const setSort = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'setSort', setSort))
    const pane = usePanesStore.getState().panes.left

    render(<HeaderRow pane={{ ...pane, sortKey: 'size', sortDirection: 'desc' }} />)
    const nameHeader = screen.getByRole('button', { name: /Name/ })
    const sizeHeader = screen.getByRole('button', { name: /Size/ })

    expect(nameHeader).toHaveClass('w-full')
    expect(nameHeader).not.toHaveClass('justify-end')
    // Right-aligned columns keep their label over the numbers, chevron after it.
    expect(sizeHeader).toHaveClass('justify-end')
    expect(sizeHeader.lastElementChild?.tagName.toLowerCase()).toBe('svg')

    await user.click(nameHeader)
    expect(setSort).toHaveBeenCalledWith('left', 'name')
  })

  it('keeps every column fixed-width so resizing one column leaves the others alone', () => {
    expect(columnFlexStyle('name', { name: 384 })).toEqual({
      flex: '0 0 384px',
      width: '384px',
    })
    expect(columnFlexStyle('type', { type: 184 })).toEqual({
      flex: '0 0 184px',
      width: '184px',
    })
    const expectedTwoColumnContentWidth = 502
    expect(
      paneContentWidth(
        [
          { key: 'name', visible: true },
          { key: 'size', visible: true },
        ],
        { name: 384, size: 96 },
      ),
    ).toBe(expectedTwoColumnContentWidth)
  })

  it('resizes a column by dragging its header divider', () => {
    const pane = usePanesStore.getState().panes.left
    render(<HeaderRow pane={{ ...pane, sortKey: 'type', sortDirection: 'asc' }} />)

    const divider = screen.getByRole('separator', { name: 'Resize Type column' })
    fireEvent.pointerDown(divider, { button: 0, clientX: 100, pointerId: 1 })
    fireEvent.pointerMove(divider, { clientX: 140, pointerId: 1 })
    fireEvent.pointerUp(divider, { pointerId: 1 })

    const expectedResizedTypeWidth = 176
    expect(useLayoutStore.getState().columnWidths.type).toBe(expectedResizedTypeWidth)
  })

  it('relabels the Modified column to Deleted when browsing the trash pane', () => {
    const pane = usePanesStore.getState().panes.left
    render(
      <HeaderRow pane={{ ...pane, path: TRASH_PATH, sortKey: 'modified', sortDirection: 'asc' }} />,
    )

    expect(screen.getByRole('button', { name: /Deleted/ })).toBeInTheDocument()
    expect(screen.getByRole('separator', { name: 'Resize Deleted column' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Modified/ })).not.toBeInTheDocument()
  })
})
