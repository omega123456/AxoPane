import { act, render, screen, waitFor } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import { expect, vi } from 'vitest'
import { SearchPalette } from '@/components/search/SearchPalette'
import { ipc } from '@/tests/ipc-mock'
import type { FolderSizeIndexStatus, SearchHit, SearchPage } from '@/lib/types/ipc'
import { usePanesStore } from '@/stores/panes-store'
import { useRecentFoldersStore } from '@/stores/recent-folders-store'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import type { Restore } from '@/tests/utils/dom-stubs'
import { EVERYTHING_INDEX_READY } from '@/tests/utils/index-status-fixtures'
import { resetAppStores, stubStoreAction } from '@/tests/utils/stores'

type PanesState = ReturnType<typeof usePanesStore.getState>
type UserSession = ReturnType<typeof userEvent.setup>

const MATCH_HIGHLIGHT_END = 3

export const navigatePane = vi.fn<PanesState['navigatePane']>(() => Promise.resolve())
export const openTabFromPath = vi.fn<PanesState['openTabFromPath']>(() => Promise.resolve())

let restorePaneActions: Restore[] = []

export const macPage = { capabilities: { backend: 'macIndex', foldersOnly: false } } as const

export function hit(name: string, isDir = false, parent = 'C:\\Work'): SearchHit {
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

export function page(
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

export function setIndexStatus(status: FolderSizeIndexStatus) {
  ipc.override('folder_size_index_status', status)
  act(() => usePanesStore.setState({ folderSizeIndexStatus: status }))
}

export async function openPalette() {
  await act(async () => useSearchPaletteStore.getState().open())
}

export async function renderPalette() {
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

export function input() {
  return screen.getByRole('combobox', { name: 'Search everywhere' })
}

export function options() {
  return screen.queryAllByRole('option')
}

export async function search(user: UserSession, query: string) {
  await user.clear(input())
  await user.type(input(), query)
  await waitFor(() => expect(useSearchPaletteStore.getState().status).not.toBe('loading'))
}

export function setUpSearchPaletteTest() {
  navigatePane.mockClear()
  openTabFromPath.mockClear()
  resetAppStores()
  restorePaneActions = [
    stubStoreAction(usePanesStore, 'navigatePane', navigatePane),
    stubStoreAction(usePanesStore, 'openTabFromPath', openTabFromPath),
  ]
  usePanesStore.setState({ activePaneId: 'left' })
  useRecentFoldersStore.getState().hydrate([])
  useSearchPaletteStore.getState().reset()
  setIndexStatus(EVERYTHING_INDEX_READY)
}

export function tearDownSearchPaletteTest() {
  act(() => {
    useSearchPaletteStore.getState().reset()
  })
  for (const restore of restorePaneActions) {
    restore()
  }
}
