import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { FilePane } from '@/components/pane/FilePane'
import { useSelectionStore } from '@/stores/selection-store'
import { useTabsStore } from '@/stores/tabs-store'
import { mockGridViewport, withDocumentZoom } from '@/tests/utils/dom-stubs'
import { TEST_ROOT } from '@/tests/utils/fixture-constants'
import { selectEntries } from '@/tests/utils/stores'
import { file, resetFilePaneTestStores, restoreRealTimers, seedPane } from './file-pane-helpers'

const GRID_VIEWPORT_WIDTH = 640
const GRID_VIEWPORT_HEIGHT = 480
const INTER_COLUMN_GAP_X = 215
const FIRST_ROW_TOP_MARGIN_Y = 3
const SECOND_COLUMN_TILE_X = 300
const FIRST_ROW_TILE_Y = 50
const SECOND_THUMBNAIL_ROW_Y = 231
const SECOND_THUMBNAIL_TILE_Y = 300

describe('FilePane marquee selection', () => {
  beforeEach(() => {
    resetFilePaneTestStores()
  })

  afterEach(() => {
    restoreRealTimers()
  })

  it('rubber-band selects rows the drag rectangle overlaps, showing the marquee while dragging', () => {
    seedPane({
      path: 'C:\\',
      entries: [file('Alpha'), file('Beta'), file('Gamma')],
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
      entries: [file('Alpha'), file('Beta'), file('Gamma'), file('Delta')],
    })

    render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')
    scroller.getBoundingClientRect = () =>
      DOMRect.fromRect({ x: 150, y: 30, width: 600, height: 300 })
    onTestFinished(withDocumentZoom('1.5'))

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
    fireEvent.mouseUp(document)
  })

  it('intersects only the graphical icon tile under a marquee instead of selecting its entire visual row', async () => {
    onTestFinished(mockGridViewport(GRID_VIEWPORT_WIDTH, GRID_VIEWPORT_HEIGHT))
    act(() => {
      useTabsStore.getState().patchActiveTab('left', { viewMode: 'icons' })
    })
    seedPane({
      path: 'C:\\',
      entries: [file('Alpha'), file('Beta'), file('Gamma')],
    })

    render(<FilePane paneId="left" />)
    const grid = await screen.findByRole('grid', { name: 'Icons for C:\\' })
    await waitFor(() => expect(grid).toHaveAttribute('aria-colcount', '3'))

    fireEvent.mouseDown(grid, {
      button: 0,
      clientX: INTER_COLUMN_GAP_X,
      clientY: FIRST_ROW_TOP_MARGIN_Y,
    })
    fireEvent.mouseMove(document, { clientX: SECOND_COLUMN_TILE_X, clientY: FIRST_ROW_TILE_Y })

    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Beta'])
    fireEvent.mouseUp(document)
  })

  it('intersects thumbnail cards by their virtual grid row rather than Details row height', async () => {
    onTestFinished(mockGridViewport(GRID_VIEWPORT_WIDTH, GRID_VIEWPORT_HEIGHT))
    act(() => {
      useTabsStore.getState().patchActiveTab('left', { viewMode: 'thumbnails' })
    })
    seedPane({
      path: 'C:\\',
      entries: [
        file('Alpha'),
        file('Beta'),
        file('Gamma'),
        file('Delta'),
        file('Epsilon'),
        file('Zeta'),
      ],
    })

    render(<FilePane paneId="left" />)
    const grid = await screen.findByRole('grid', { name: 'Large thumbnails for C:\\' })
    await waitFor(() => expect(grid).toHaveAttribute('aria-colcount', '3'))

    // The second visual row starts at 228px. Starting in its padding and
    // ending inside column two selects Epsilon alone, even though Details'
    // 30px rows would map this y-coordinate to a different entry.
    fireEvent.mouseDown(grid, {
      button: 0,
      clientX: INTER_COLUMN_GAP_X,
      clientY: SECOND_THUMBNAIL_ROW_Y,
    })
    fireEvent.mouseMove(document, {
      clientX: SECOND_COLUMN_TILE_X,
      clientY: SECOND_THUMBNAIL_TILE_Y,
    })

    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Epsilon'])
    fireEvent.mouseUp(document)
  })

  it('unions a Ctrl-drag marquee with the pre-existing selection instead of replacing it', () => {
    seedPane({
      path: 'C:\\',
      entries: [file('Alpha'), file('Beta'), file('Gamma')],
    })
    selectEntries('left', ['Alpha'])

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
      path: TEST_ROOT,
      entries: [file('Alpha'), file('Beta')],
    })
    selectEntries('left', ['Alpha'])

    render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    fireEvent.mouseDown(scroller, { button: 0, clientX: 10, clientY: 5 })
    fireEvent.mouseUp(document)

    expect(screen.queryByTestId('marquee-selection')).not.toBeInTheDocument()
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([])
  })

  it('ignores a marquee drag started on a row so normal row click-selection still applies', () => {
    seedPane({
      path: TEST_ROOT,
      entries: [file('Alpha'), file('Beta')],
    })

    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })

    fireEvent.mouseDown(row, { button: 0, clientX: 10, clientY: 5 })
    fireEvent.mouseMove(document, { clientX: 10, clientY: 65 })

    expect(screen.queryByTestId('marquee-selection')).not.toBeInTheDocument()
  })
})
