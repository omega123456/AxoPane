import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach } from 'vitest'
import { echoSavedConfig } from '@/tests/ipc-mock'
import { FavouritesPanel } from '@/components/tree/FavouritesPanel'
import { useConfigStore } from '@/stores/config-store'
import { useContextMenuStore } from '@/stores/context-menu-store'
import { useDragStore } from '@/stores/drag-store'
import { useLayoutStore } from '@/stores/layout-store'
import { resetAppStores, setPaneState } from '@/tests/utils/stores'
import { TEST_ROOT } from '@/tests/utils/fixture-constants'

const FAVOURITES = [
  'C:\\Users\\Omega\\Documents',
  'C:\\Users\\Omega\\Downloads',
  'D:\\projects',
  'E:\\',
  'C:\\Users\\Omega\\Music',
]
const TWO_FAVOURITES = 2
const OVERSIZED_HEIGHT_CAP_PX = 300
const FAVOURITE_ROW_HEIGHT_PX = 28
const TWO_ROWS_SHOWN_HEIGHT_PX = FAVOURITE_ROW_HEIGHT_PX * TWO_FAVOURITES
const DRAGGED_HEIGHT_PX = 36
const STEPPED_HEIGHT_PX = 64

beforeEach(() => {
  resetAppStores()
  useDragStore.getState().end()
})

describe('FavouritesPanel', () => {
  it('collapses to its heading with a count and saves the collapsed state', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    useConfigStore.setState({ favourites: FAVOURITES })
    render(<FavouritesPanel />)

    const heading = screen.getByRole('button', { name: 'Favourites' })
    expect(heading).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Documents' })).toBeInTheDocument()

    await user.click(heading)

    expect(heading).toHaveAttribute('aria-expanded', 'false')
    expect(heading).toHaveTextContent('Favourites5')
    expect(screen.queryByRole('button', { name: 'Documents' })).not.toBeInTheDocument()
    expect(saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ config: expect.objectContaining({ favouritesCollapsed: true }) }),
    )

    await user.click(heading)
    expect(screen.getByRole('button', { name: 'Documents' })).toBeInTheDocument()
  })

  it('scrolls favourites inside a capped list of their own', () => {
    useConfigStore.setState({ favourites: FAVOURITES })
    render(<FavouritesPanel />)

    const list = screen
      .getByRole('button', { name: 'Documents' })
      .closest('[data-favourite-row]')?.parentElement
    expect(list).toHaveStyle({ maxHeight: '112px' })
    expect(list?.className).toContain('overflow-y-auto')
  })

  it('resizes the list from its shown height and persists the result', async () => {
    const saveConfig = echoSavedConfig()
    useConfigStore.setState({ favourites: FAVOURITES.slice(0, TWO_FAVOURITES) })
    act(() => useLayoutStore.getState().setFavouritesHeightPx(OVERSIZED_HEIGHT_CAP_PX))
    render(<FavouritesPanel />)

    const handle = screen.getByRole('separator', { name: 'Resize favourites' })
    expect(handle).toHaveAttribute('aria-valuenow', String(TWO_ROWS_SHOWN_HEIGHT_PX))
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 80 })
    expect(useLayoutStore.getState().favouritesHeightPx).toBe(DRAGGED_HEIGHT_PX)

    fireEvent.pointerUp(handle, { pointerId: 1 })
    await waitFor(() =>
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({
            layout: expect.objectContaining({ favouritesHeightPx: DRAGGED_HEIGHT_PX }),
          }),
        }),
      ),
    )

    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(useLayoutStore.getState().favouritesHeightPx).toBe(STEPPED_HEIGHT_PX)
  })

  it('hides the resize handle while collapsed or empty', () => {
    useConfigStore.setState({ favourites: FAVOURITES, favouritesCollapsed: true })
    const { unmount } = render(<FavouritesPanel />)
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    unmount()

    act(() => useConfigStore.setState({ favourites: [], favouritesCollapsed: false }))
    render(<FavouritesPanel />)
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })

  it('marks the favourite for the active pane folder', () => {
    useConfigStore.setState({ favourites: FAVOURITES })
    setPaneState('left', { path: 'D:\\projects' })
    render(<FavouritesPanel />)

    const row = screen.getByRole('button', { name: 'projects' }).closest('[data-favourite-row]')
    expect(row?.className).toContain('bg-light-hover')
  })

  it('accepts folder drops on the heading while collapsed and ignores other drags', async () => {
    useConfigStore.setState({ favourites: ['C:\\A'], favouritesCollapsed: true })
    render(<FavouritesPanel />)
    const heading = screen.getByRole('button', { name: /Favourites/ })

    const ignored = createEvent.dragOver(heading)
    fireEvent(heading, ignored)
    expect(ignored.defaultPrevented).toBe(false)
    fireEvent.drop(heading)
    expect(useConfigStore.getState().favourites).toEqual(['C:\\A'])

    useDragStore.getState().begin({
      kind: 'file-transfer',
      sourcePaneId: 'left',
      sourceDir: TEST_ROOT,
      items: [{ id: 'dir', name: 'B', path: 'C:\\B', isDir: true, sizeBytes: null }],
    })
    const accepted = createEvent.dragOver(heading, { dataTransfer: { dropEffect: '' } })
    fireEvent(heading, accepted)
    expect(accepted.defaultPrevented).toBe(true)
    fireEvent.drop(heading, { dataTransfer: { dropEffect: '' } })

    await waitFor(() => expect(useConfigStore.getState().favourites).toEqual(['C:\\A', 'C:\\B']))
  })

  it('moves a favourite dropped on the heading to the end of the list', async () => {
    useConfigStore.setState({ favourites: ['C:\\A', 'C:\\B', 'C:\\C'] })
    render(<FavouritesPanel />)

    act(() => useDragStore.getState().begin({ kind: 'favourite', path: 'C:\\A' }))
    fireEvent.drop(screen.getByRole('button', { name: 'Favourites' }), {
      dataTransfer: { dropEffect: '' },
    })

    await waitFor(() =>
      expect(useConfigStore.getState().favourites).toEqual(['C:\\B', 'C:\\C', 'C:\\A']),
    )
  })

  it('shows a custom name with the path as a tooltip and in the context menu title', () => {
    useConfigStore.setState({
      favourites: FAVOURITES,
      favouriteNames: { 'D:\\projects': 'Code' },
    })
    render(<FavouritesPanel />)

    const row = screen.getByRole('button', { name: 'Code' })
    expect(row).toHaveAttribute('title', 'D:\\projects')
    expect(screen.getByRole('button', { name: 'Documents' })).not.toHaveAttribute('title')

    fireEvent.contextMenu(row, { clientX: 10, clientY: 20 })
    expect(useContextMenuStore.getState().menu?.title).toBe('Code')
  })

  it('renames a favourite inline and commits on Enter', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    useConfigStore.setState({ favourites: FAVOURITES, renamingFavourite: 'D:\\projects' })
    render(<FavouritesPanel />)

    const input = screen.getByRole('textbox', { name: 'Rename favourite projects' })
    expect(input).toHaveFocus()
    expect(input.closest('[data-favourite-row]')).toHaveAttribute('draggable', 'false')
    await user.keyboard('Code{Enter}')

    expect(await screen.findByRole('button', { name: 'Code' })).toBeInTheDocument()
    expect(useConfigStore.getState().renamingFavourite).toBeNull()
    expect(saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({ favouriteNames: { 'D:\\projects': 'Code' } }),
      }),
    )
  })

  it('cancels an inline rename on Escape without saving', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    useConfigStore.setState({ favourites: FAVOURITES, renamingFavourite: 'D:\\projects' })
    render(<FavouritesPanel />)

    await user.keyboard('Code{Escape}')

    expect(await screen.findByRole('button', { name: 'projects' })).toBeInTheDocument()
    expect(useConfigStore.getState().favouriteNames).toEqual({})
    expect(saveConfig).not.toHaveBeenCalled()
  })
})
