import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import { macIndexStatus } from '@/tests/utils/index-status-fixtures'
import {
  hit,
  input,
  macPage,
  openPalette,
  page,
  renderPalette,
  search,
  setIndexStatus,
  setUpSearchPaletteTest,
  tearDownSearchPaletteTest,
} from './search-palette-helpers'

const INITIAL_SCANNED_ITEMS = 42
const LARGE_SCANNED_ITEMS = 1_204_388
const TWO_MATCHED_RESULTS = 2
const FIRST_PROGRESS_SCAN_COUNT = 10
const SECOND_PROGRESS_SCAN_COUNT = 20

describe('SearchPalette scopes and index states', () => {
  beforeEach(() => {
    setUpSearchPaletteTest()
  })

  afterEach(() => {
    tearDownSearchPaletteTest()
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
})
