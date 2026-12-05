import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SearchPalette } from '@/components/search/SearchPalette'
import { ipc } from '@/tests/ipc-mock'
import type { SearchPage } from '@/lib/types/ipc'
import { useConfigStore } from '@/stores/config-store'
import { useRecentFoldersStore } from '@/stores/recent-folders-store'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import { requireInputElement } from '@/tests/utils/assertions'
import {
  hit,
  input,
  navigatePane,
  openPalette,
  openTabFromPath,
  options,
  page,
  renderPalette,
  search,
  setUpSearchPaletteTest,
  tearDownSearchPaletteTest,
} from './search-palette-helpers'

const DEFAULT_QUERY_LENGTH = 3
const SHORT_PAGE_COUNT = 5
const SHORT_PAGE_TOTAL = 6
const LARGE_PAGE_COUNT = 50
const LARGE_PAGE_TOTAL = 60

describe('SearchPalette navigation and results', () => {
  beforeEach(() => {
    setUpSearchPaletteTest()
  })

  afterEach(() => {
    tearDownSearchPaletteTest()
  })

  it('renders nothing while closed', () => {
    render(<SearchPalette />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers favourites and recent folders before a query', async () => {
    const user = userEvent.setup()
    act(() => {
      useConfigStore.setState({
        favourites: ['C:\\Users\\alex\\Desktop'],
        favouriteNames: { 'C:\\Users\\alex\\Desktop': 'My desk' },
      })
      useRecentFoldersStore
        .getState()
        .hydrate(['C:\\Users\\alex\\Desktop', 'D:\\Photos\\2026', 'C:\\dev'])
    })
    await renderPalette()
    expect(input()).toHaveFocus()
    const listbox = screen.getByRole('listbox', { name: 'Favourites and recent folders' })
    expect(
      within(listbox)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['My deskC:\\Users\\alex', '2026D:\\Photos', 'devC:\\'])
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}{PageDown}{PageUp}')
    expect(input()).toHaveAttribute('aria-activedescendant', 'search-option-0')
    await user.keyboard('{Control>}{End}{/Control}')
    expect(input()).toHaveAttribute('aria-activedescendant', 'search-option-2')
    await user.keyboard('{Control>}{Home}{/Control}{ArrowDown}{Tab}')
    expect(input()).toHaveValue('D:\\Photos\\2026\\')
    expect(screen.getByText('Everything')).toBeInTheDocument()
  })

  it('opens a recent folder with Enter', async () => {
    const user = userEvent.setup()
    act(() => useRecentFoldersStore.getState().hydrate(['/Users/alex/Projects']))
    await renderPalette()
    await user.keyboard('{Tab}')
    expect(input()).toHaveValue('/Users/alex/Projects/')
    await user.clear(input())
    await user.keyboard('{Enter}')
    expect(openTabFromPath).toHaveBeenCalledWith('left', '/Users/alex/Projects', {
      revealPath: undefined,
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('region', { name: 'Left pane' })).toHaveFocus()
  })

  it('shows ranked results, highlights and counts', async () => {
    const user = userEvent.setup()
    await renderPalette()
    await user.type(input(), 'in')
    expect(screen.getByText('Keep typing. Search starts at 3 characters')).toBeInTheDocument()
    await search(user, 'inv')
    expect(options().map((option) => option.getAttribute('aria-setsize'))).toEqual(['2', '2'])
    expect(screen.getByText('Everything · 2 results')).toBeInTheDocument()
    expect(screen.getByText('2 results')).toHaveAttribute('role', 'status')
    expect(options()[0].querySelector('mark')?.textContent).toBe('Invoice')
  })

  it('activates hits with Enter variants and completes folders with Tab', async () => {
    const user = userEvent.setup()
    const opened: string[] = []
    ipc.override('open_path', (request) => {
      opened.push(request.path)
    })
    await renderPalette()
    await search(user, 'inv')
    await user.keyboard('{Tab}')
    expect(input()).toHaveValue('Invoices/')

    await search(user, 'inv')
    await user.keyboard('{ArrowDown}')
    await user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(opened).toEqual(['C:\\Users\\alex\\Documents\\invoice-0412.pdf'])

    await openPalette()
    await search(user, 'inv')
    await user.keyboard('{ArrowDown}{Control>}{Enter}{/Control}')
    expect(openTabFromPath).toHaveBeenCalledWith('left', 'C:\\Users\\alex\\Documents', {
      revealPath: 'C:\\Users\\alex\\Documents\\invoice-0412.pdf',
    })

    await openPalette()
    await search(user, 'inv')
    await user.keyboard('{Enter}')
    expect(openTabFromPath).toHaveBeenLastCalledWith('left', 'C:\\Users\\alex\\Invoices', {
      revealPath: undefined,
    })
  })

  it('clears the query on Escape, then closes', async () => {
    const user = userEvent.setup()
    await renderPalette()
    await search(user, 'inv')
    await user.keyboard('{Escape}')
    expect(input()).toHaveValue('')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the palette open and reselects the query on its own shortcut', async () => {
    const user = userEvent.setup()
    await renderPalette()
    await user.type(input(), 'inv')
    await user.keyboard('{F4}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    const searchInput = requireInputElement(input(), 'search input')
    expect(searchInput.selectionStart).toBe(0)
    expect(searchInput.selectionEnd).toBe(DEFAULT_QUERY_LENGTH)
  })

  it('activates rows with the mouse and follows the hover', async () => {
    const user = userEvent.setup()
    const opened: string[] = []
    ipc.override('open_path', (request) => {
      opened.push(request.path)
    })
    await renderPalette()
    await search(user, 'inv')
    fireEvent.mouseMove(options()[1])
    expect(input()).toHaveAttribute('aria-activedescendant', 'search-option-1')
    await user.keyboard('{Shift>}')
    await user.click(options()[1])
    await user.keyboard('{/Shift}')
    expect(opened).toEqual(['C:\\Users\\alex\\Documents\\invoice-0412.pdf'])

    await openPalette()
    await search(user, 'inv')
    await user.keyboard('{Control>}')
    await user.click(options()[0])
    await user.keyboard('{/Control}')
    const expectedOpenCall = ['left', 'C:\\Users\\alex\\Invoices', { revealPath: undefined }]
    expect(openTabFromPath.mock.calls).toEqual([expectedOpenCall])

    await openPalette()
    await search(user, 'inv')
    await user.click(options()[0])
    expect(openTabFromPath.mock.calls).toEqual([expectedOpenCall, expectedOpenCall])
    expect(navigatePane).not.toHaveBeenCalled()
  })

  it('loads more results at the end of the list', async () => {
    const user = userEvent.setup()
    const first = Array.from({ length: SHORT_PAGE_COUNT }, (_, index) =>
      hit(`report-${index}.docx`),
    )
    const sixthReport = hit('report-5.docx')
    ipc.override('search_query', page(first, SHORT_PAGE_TOTAL, { truncated: true }))
    ipc.override('search_page', () =>
      page([sixthReport], SHORT_PAGE_TOTAL, { offset: SHORT_PAGE_COUNT }),
    )
    await renderPalette()
    await search(user, 'report')
    await waitFor(() =>
      expect(options().map((option) => option.getAttribute('aria-posinset'))).toEqual([
        '1',
        '2',
        '3',
        '4',
        '5',
        '6',
      ]),
    )
    expect(screen.getByText('Everything · 6 results · refine your search')).toBeInTheDocument()

    const many = Array.from({ length: LARGE_PAGE_COUNT }, (_, index) => hit(`item-${index}.txt`))
    const nextPageItem = hit(`item-${LARGE_PAGE_COUNT}.txt`)
    let pageRequests = 0
    let release: () => void = () => {}
    ipc.override('search_query', page(many, LARGE_PAGE_TOTAL))
    ipc.override('search_page', (request) => {
      pageRequests += 1
      return new Promise<SearchPage>((resolve) => {
        release = () =>
          resolve(
            page([hit(`item-${request.offset}.txt`)], LARGE_PAGE_TOTAL, { offset: request.offset }),
          )
      })
    })
    await search(user, 'item')
    expect(screen.getByText('Everything · Showing 50 of 60')).toBeInTheDocument()
    await user.keyboard('{Control>}{End}{/Control}')
    await waitFor(() => expect(useSearchPaletteStore.getState().loadingMore).toBe(true))
    await act(async () => release())
    await waitFor(() =>
      expect(useSearchPaletteStore.getState().items.map((item) => item.name)).toEqual([
        ...many.map((item) => item.name),
        nextPageItem.name,
      ]),
    )
    expect(pageRequests).toBe(1)
  })

  it('closes on a click outside but not on its trigger', async () => {
    const user = userEvent.setup()
    await renderPalette()
    await user.click(screen.getByRole('button', { name: 'Trigger' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
