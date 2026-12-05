import { act, render, screen } from '@testing-library/react'
import { beforeEach } from 'vitest'
import { StatusBar } from '@/components/shell/StatusBar'
import { useConfigStore } from '@/stores/config-store'
import { usePanesStore } from '@/stores/panes-store'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import { windowsChildPath } from '@/tests/utils/fixture-constants'
import {
  EVERYTHING_INDEX_READY,
  EVERYTHING_INDEX_UNAVAILABLE,
} from '@/tests/utils/index-status-fixtures'
import { resetAppStores, selectEntries, setPaneState } from '@/tests/utils/stores'
import { volumeInfo } from '@/tests/utils/volume-fixtures'

const USERS_PATH = 'C:\\Users'
const REPORT_SIZE_BYTES = 1024
const DOCS_ITEM_COUNT = 2
const DOCS_INDEXED_SIZE_BYTES = 2048

const reportEntry = fileEntry(windowsChildPath(USERS_PATH, 'Report.txt'), {
  id: 'r',
  sizeBytes: REPORT_SIZE_BYTES,
  typeLabel: 'TXT file',
})

const docsEntry = directoryEntry(windowsChildPath(USERS_PATH, 'Docs'), {
  id: 'd',
  itemCount: DOCS_ITEM_COUNT,
})

const systemVolume = volumeInfo({
  label: 'System',
  totalBytes: 4_000_000_000_000,
  freeBytes: 412_000_000_000,
})

beforeEach(() => {
  resetAppStores()
  useConfigStore.setState({ autoFolderSize: true })
})

function selectAll(indexAvailable: boolean) {
  setPaneState('left', {
    path: USERS_PATH,
    typing: false,
    entries: [reportEntry, docsEntry],
    focusedEntryId: 'r',
  })
  act(() => {
    usePanesStore.setState({
      activePaneId: 'left',
      volumes: [],
      folderSizeIndexStatus: indexAvailable ? EVERYTHING_INDEX_READY : EVERYTHING_INDEX_UNAVAILABLE,
      sizeStates: {
        [docsEntry.path]: {
          state: 'ready',
          source: 'everything',
          sizeBytes: DOCS_INDEXED_SIZE_BYTES,
        },
      },
    })
  })
  selectEntries('left', ['r', 'd'])
}

describe('StatusBar', () => {
  it('renders counts, focused entry, and volume free space from the stores', () => {
    setPaneState('left', {
      path: USERS_PATH,
      typing: false,
      entries: [reportEntry, docsEntry, reportEntry],
      focusedEntryId: 'r',
    })
    act(() => {
      usePanesStore.setState({ activePaneId: 'left', volumes: [systemVolume] })
    })
    selectEntries('left', ['r'])

    render(<StatusBar />)

    expect(screen.getByText('3 items')).toBeInTheDocument()
    expect(screen.getByText('1 selected')).toBeInTheDocument()
    expect(screen.getByText(/Report.txt/)).toBeInTheDocument()
    expect(screen.getByText(/free of/)).toBeInTheDocument()
  })

  it('shows a filtering indicator and a folder focus label without a volume', () => {
    setPaneState('left', {
      path: USERS_PATH,
      typing: true,
      entries: [docsEntry],
      focusedEntryId: 'd',
    })
    act(() => {
      usePanesStore.setState({ activePaneId: 'left', volumes: [] })
    })

    render(<StatusBar />)

    expect(screen.getByText('Filtering…')).toBeInTheDocument()
    expect(screen.getByText(/· folder/)).toBeInTheDocument()
    expect(screen.getByText('0 selected')).toBeInTheDocument()
  })

  it('shows terse counting feedback while explicit items sorting is pending', () => {
    setPaneState('left', {
      path: USERS_PATH,
      sortKey: 'items',
      itemsSortStatus: 'counting',
      entries: [docsEntry],
    })
    act(() => {
      usePanesStore.setState({ activePaneId: 'left' })
    })

    render(<StatusBar />)

    expect(screen.getByRole('status', { name: 'Counting items…' })).toBeInTheDocument()
  })

  it('follows the active pane when it changes', () => {
    setPaneState('left', { path: 'C:\\Left', typing: false, entries: [] })
    setPaneState('right', { path: 'C:\\Right', typing: false, entries: [reportEntry] })
    act(() => {
      usePanesStore.setState({ activePaneId: 'left' })
    })

    render(<StatusBar />)
    expect(screen.getByText('C:\\Left')).toBeInTheDocument()
    expect(screen.getByText('0 items')).toBeInTheDocument()

    act(() => {
      usePanesStore.setState({ activePaneId: 'right' })
    })

    expect(screen.getByText('C:\\Right')).toBeInTheDocument()
    expect(screen.getByText('1 items')).toBeInTheDocument()
  })

  it('totals selected files only when no folder-size index is available', () => {
    selectAll(false)

    render(<StatusBar />)

    expect(screen.getByText('2 selected')).toBeInTheDocument()
    expect(screen.getByText('1.0 KB')).toBeInTheDocument()
  })

  it('adds indexed folder sizes to the selection total', () => {
    selectAll(true)

    render(<StatusBar />)

    expect(screen.getByText('3.0 KB')).toBeInTheDocument()
  })

  it('leaves folder sizes out when automatic folder sizing is off', () => {
    selectAll(true)
    useConfigStore.setState({ autoFolderSize: false })

    render(<StatusBar />)

    expect(screen.getByText('1.0 KB')).toBeInTheDocument()
  })

  it('omits the size when no selected item has a known size', () => {
    selectAll(false)
    selectEntries('left', ['d'])

    render(<StatusBar />)

    expect(screen.getByText('1 selected')).toBeInTheDocument()
    expect(screen.queryByText(/ B$/)).not.toBeInTheDocument()
  })

  it('hides the focused entry name while several items are selected', () => {
    selectAll(true)

    render(<StatusBar />)

    expect(screen.queryByText(/Report.txt/)).not.toBeInTheDocument()
  })
})
