import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SearchPalette } from '@/components/search/SearchPalette'
import { ipc } from '@/tests/ipc-mock'
import type { FolderSizeIndexStatus, SearchHit, SearchPage } from '@/lib/types/ipc'
import { useConfigStore } from '@/stores/config-store'
import { usePanesStore } from '@/stores/panes-store'
import { useRecentFoldersStore } from '@/stores/recent-folders-store'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import { requireInputElement } from '@/tests/utils/assertions'
import type { Restore } from '@/tests/utils/dom-stubs'
import { EVERYTHING_INDEX_READY, macIndexStatus } from '@/tests/utils/index-status-fixtures'
import { resetAppStores, stubStoreAction } from '@/tests/utils/stores'

type PanesState = ReturnType<typeof usePanesStore.getState>

const DEFAULT_QUERY_LENGTH = 3
const MATCH_HIGHLIGHT_END = 3
const INITIAL_SCANNED_ITEMS = 42
const LARGE_SCANNED_ITEMS = 1_204_388
const TWO_MATCHED_RESULTS = 2
const FIRST_PROGRESS_SCAN_COUNT = 10
const SECOND_PROGRESS_SCAN_COUNT = 20
const SHORT_PAGE_COUNT = 5
const SHORT_PAGE_TOTAL = 6
const LARGE_PAGE_COUNT = 50
const LARGE_PAGE_TOTAL = 60

let restorePaneActions: Restore[] = []
let navigatePane: ReturnType<typeof vi.fn<PanesState['navigatePane']>>
let openTabFromPath: ReturnType<typeof vi.fn<PanesState['openTabFromPath']>>

function hit(name: string, isDir = false, parent = 'C:\\Work'): SearchHit {
  return {
    path: `${parent}\\${name}`,
    name: name,
    parentPath: parent,
    isDir: isDir,
    modifiedAt: null,
    nameRanges: [[0, MATCH_HIGHLIGHT_END]],
    parentRanges: [],
  }
}

function page(
  items: SearchHit[],
  total = items.length,
  extra: Partial<SearchPage> = {},
): SearchPage {
  return {
    queryId: 1,
    offset: 0,
    total: total,
    truncated: false,
    items: items,
    capabilities: { backend: 'everything', foldersOnly: false },
    ...extra,
  }
}

const macPage = { capabilities: { backend: 'macIndex', foldersOnly: false } } as const

function setIndexStatus(status: FolderSizeIndexStatus) {
  ipc.override('folder_size_index_status', status)
  act(() => usePanesStore.setState({ folderSizeIndexStatus: status }))
}

async function renderPalette() {
  const view = render(
    <>
      <SearchPalette />
      <section data-pane-id="left" tabIndex={-1} aria-label="Left pane" />
      <button type="button" data-search-trigger="">
        Trigger
      </button>
      <button type="button">Elsewhere</button>
    </>,
  )
  await openPalette()
  return view
}

/** Opens the palette and lets its index-status refresh settle. */
async function openPalette() {
  await act(async () => useSearchPaletteStore.getState().open())
}

const input = () => screen.getByRole('combobox', { name: 'Search everywhere' })
const options = () => screen.queryAllByRole('option')

async function search(user: ReturnType<typeof userEvent.setup>, query: string) {
  await user.clear(input())
  await user.type(input(), query)
  await waitFor(() => expect(useSearchPaletteStore.getState().status).not.toBe('loading'))
}

beforeEach(() => {
  navigatePane = vi.fn<PanesState['navigatePane']>(() => Promise.resolve())
  openTabFromPath = vi.fn<PanesState['openTabFromPath']>(() => Promise.resolve())
  resetAppStores()
  restorePaneActions = [
    stubStoreAction(usePanesStore, 'navigatePane', navigatePane),
    stubStoreAction(usePanesStore, 'openTabFromPath', openTabFromPath),
  ]
  usePanesStore.setState({ activePaneId: 'left' })
  useRecentFoldersStore.getState().hydrate([])
  useSearchPaletteStore.getState().reset()
  setIndexStatus(EVERYTHING_INDEX_READY)
})

afterEach(() => {
  act(() => {
    useSearchPaletteStore.getState().reset()
  })
  for (const restore of restorePaneActions) {
    restore()
  }
})

describe('SearchPalette', () => {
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

  it('reruns with a new scope and disables files for a folder-only index', async () => {
    const user = userEvent.setup()
    const scopes: string[] = []
    ipc.override('search_query', (request) => {
      scopes.push(request.scope)
      return page([hit('Invoices', true)])
    })
    await renderPalette()
    await search(user, 'inv')
    await user.click(screen.getByRole('button', { name: 'Folders' }))
    await waitFor(() => expect(scopes).toEqual(['all', 'folders']))
    expect(screen.getByRole('button', { name: 'Folders' })).toHaveAttribute('aria-pressed', 'true')
    expect(input()).toHaveFocus()

    act(() => useSearchPaletteStore.getState().reset())
    setIndexStatus(macIndexStatus({ fileNamesAvailable: false }))
    await openPalette()
    expect(screen.getByRole('button', { name: 'Files' })).toBeDisabled()
    expect(
      screen.getByText('File names aren’t available on this Mac right now.'),
    ).toBeInTheDocument()
    expect(input()).toHaveAttribute('placeholder', 'Search folders, or type a path like alex/')
    expect(screen.getByText('Folders on this Mac')).toBeInTheDocument()
  })

  it('offers files on macOS as soon as file names exist, before any query', async () => {
    setIndexStatus(macIndexStatus({ state: 'indexing', itemsScanned: INITIAL_SCANNED_ITEMS }))
    await renderPalette()
    expect(screen.getByRole('button', { name: 'Files' })).toBeEnabled()
    expect(input()).toHaveAttribute(
      'placeholder',
      'Search files and folders, or type a path like alex/',
    )
    expect(
      screen.getByText('Results may be incomplete until indexing finishes.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Indexing files… 42 items')).toBeInTheDocument()
    expect(useSearchPaletteStore.getState().status).toBe('idle')
  })

  it('explains an unavailable backend', async () => {
    const user = userEvent.setup()
    ipc.reject('search_query', { kind: 'notReady' })
    await renderPalette()
    await search(user, 'inv')
    expect(screen.getByText('Everything isn’t running')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Get Everything' })).toHaveAttribute(
      'href',
      'https://www.voidtools.com/downloads/',
    )
    expect(input()).toHaveAttribute('aria-expanded', 'false')

    ipc.reject('search_query', { kind: 'failed', message: 'IPC queue full' })
    await search(user, 'invo')
    expect(screen.getByText('Search failed')).toBeInTheDocument()
    expect(screen.getByText('IPC queue full')).toBeInTheDocument()
  })

  it('explains the macOS index states', async () => {
    const user = userEvent.setup()
    setIndexStatus(
      macIndexStatus({ isAvailable: false, state: 'notReady', fileNamesAvailable: false }),
    )
    ipc.reject('search_query', { kind: 'notReady' })
    await renderPalette()
    await search(user, 'proj')
    expect(screen.getByText('The search index is starting')).toBeInTheDocument()
    expect(screen.getByText('Search works as soon as the index has loaded.')).toBeInTheDocument()
    ipc.reject('search_query', { kind: 'unavailable' })
    await search(user, 'proje')
    expect(screen.getByText('Search is unavailable')).toBeInTheDocument()
    expect(
      screen.getByText('Search needs the index, which could not start on this Mac.'),
    ).toBeInTheDocument()
  })

  it('points to the settings when the macOS index is off', async () => {
    const user = userEvent.setup()
    setIndexStatus(macIndexStatus({ isAvailable: false, state: 'off', fileNamesAvailable: false }))
    ipc.reject('search_query', { kind: 'unavailable' })
    await renderPalette()
    await search(user, 'proj')
    expect(screen.getByText('The search index is off')).toBeInTheDocument()
    expect(
      screen.getByText(
        'To search this Mac, turn on the folder index in Settings, under Search index.',
      ),
    ).toBeInTheDocument()
  })

  it('says when nothing matched', async () => {
    const user = userEvent.setup()
    ipc.override('search_query', page([]))
    await renderPalette()
    await search(user, 'taxes 2019')
    expect(screen.getByText('No results for “taxes 2019”')).toBeInTheDocument()
    expect(screen.getByText('No results')).toBeInTheDocument()

    ipc.override(
      'search_query',
      page([], 0, { capabilities: { backend: 'macIndex', foldersOnly: true } }),
    )
    await search(user, 'tax return')
    expect(screen.getByText('No folders match “tax return”')).toBeInTheDocument()
    expect(
      screen.getByText(
        'File names aren’t available on this Mac right now. To find a file, open its folder and type to filter.',
      ),
    ).toBeInTheDocument()
  })

  it('says when nothing matched yet while macOS is indexing', async () => {
    const user = userEvent.setup()
    setIndexStatus(macIndexStatus({ state: 'indexing' }))
    ipc.override('search_query', page([], 0, macPage))
    await renderPalette()
    await search(user, 'taxes 2019')
    expect(screen.getByText('No results yet for “taxes 2019”')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Files on this Mac are still being indexed. Search again when indexing finishes.',
      ),
    ).toBeInTheDocument()

    setIndexStatus(macIndexStatus())
    expect(screen.getByText('No results for “taxes 2019”')).toBeInTheDocument()
  })

  it('reports macOS indexing, pauses and updates in the footer', async () => {
    const user = userEvent.setup()
    setIndexStatus(macIndexStatus({ state: 'indexing', itemsScanned: LARGE_SCANNED_ITEMS }))
    ipc.override(
      'search_query',
      page(
        [hit('Projects', true, '/Users/alex'), hit('projects.md', false, '/Users/alex')],
        TWO_MATCHED_RESULTS,
        macPage,
      ),
    )
    await renderPalette()
    expect(screen.getByText('Indexing files… 1.2M items')).toBeInTheDocument()
    setIndexStatus(macIndexStatus({ state: 'indexing' }))
    expect(screen.getByText('Indexing files…')).toBeInTheDocument()
    setIndexStatus(macIndexStatus({ state: 'paused', pauseReason: 'thermal' }))
    expect(screen.getByText('Paused to keep your Mac cool')).toBeInTheDocument()
    expect(
      screen.getByText('Results may be incomplete until indexing resumes.'),
    ).toBeInTheDocument()
    setIndexStatus(macIndexStatus({ state: 'updating' }))
    await search(user, 'proj')
    expect(screen.getByText('Updating index… · 2 results')).toBeInTheDocument()
    setIndexStatus(macIndexStatus())
    expect(screen.getByText('Files and folders on this Mac · 2 results')).toBeInTheDocument()
  })

  it('announces once when file names become ready', async () => {
    setIndexStatus(macIndexStatus({ state: 'indexing', itemsScanned: FIRST_PROGRESS_SCAN_COUNT }))
    await renderPalette()
    expect(screen.queryByText('File names are ready.')).toBeNull()
    setIndexStatus(macIndexStatus({ state: 'indexing', itemsScanned: SECOND_PROGRESS_SCAN_COUNT }))
    expect(screen.queryByText('File names are ready.')).toBeNull()
    setIndexStatus(macIndexStatus())
    expect(screen.getByText('File names are ready.')).toHaveAttribute('aria-live', 'polite')
    setIndexStatus(macIndexStatus({ state: 'updating' }))
    expect(screen.getByText('File names are ready.')).toBeInTheDocument()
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
