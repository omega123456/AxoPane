import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onTestFinished, vi } from 'vitest'
import { ipc, echoSavedConfig } from './ipc-mock'
import { fixtures } from './fixtures'
import {
  SESSION_PAGE_SIZE,
  type BeginNavigationRequest,
  type DirectoryEntry,
  type ListDirRequest,
  type ListDirResponse,
  type ThumbnailCandidateRequest,
  type ThumbnailResultEvent,
} from '@/lib/types/ipc'
import { BACK_MOUSE_BUTTON, FORWARD_MOUSE_BUTTON, MIDDLE_MOUSE_BUTTON } from '@/lib/mouse-buttons'
import { renderApp } from './utils/render-app'
import {
  getRowInPane,
  LEFT_PANE_LABEL,
  requireRowInPane,
  RIGHT_PANE_LABEL,
  waitForRowInPane,
} from './utils/pane-rows'
import { captureAnimationFrames } from './utils/timers'
import { OMEGA_HOME, PROJECTS_ROOT, windowsChildPath } from './utils/fixture-constants'
import { macIndexStatus } from './utils/index-status-fixtures'
import { volumeInfo } from './utils/volume-fixtures'
import {
  beginSessionResponse,
  sessionBaseline,
  type SessionListingSpec,
} from './utils/session-fixtures'
import { usePanesStore } from '@/stores/panes-store'
import { useQueueStore } from '@/stores/queue-store'
import { useThumbnailStore } from '@/stores/thumbnail-store'

const [documents, media, report] = fixtures.list_dir.entries
const DOCUMENTS_PATH = documents.path
const THUMBNAIL_TAB_ID = 'thumb-tab'
const THUMBNAIL_DATA_URL = 'data:image/png;base64,AA=='
const REPORT_ICON_DATA_URL = 'data:image/png;base64,report-icon'
const SELECTED_ROW_CLASSES = 'bg-light-tint dark:bg-dark-tint'
const STITCHED_SESSION_ID = 42
const PINNED_ENTRIES_COUNT = 2
const FIRST_PAGE_FILLER_COUNT = SESSION_PAGE_SIZE - PINNED_ENTRIES_COUNT

const ROOT_PATHS = new Set([OMEGA_HOME, PROJECTS_ROOT, 'C:\\', 'D:\\'])

const ROOT_LISTINGS_BY_SORT_AND_FILTER: Partial<
  Record<ListDirRequest['sortKey'], Record<string, DirectoryEntry[]>>
> = {
  name: { '': [documents, media, report], Media: [media] },
  modified: { '': [media, documents, report] },
}

const reportThumbnailCandidate: ThumbnailCandidateRequest = {
  path: report.path,
  modifiedUnixSeconds: 10,
  sizeBytes: 20,
  isDirectory: false,
  priority: 'visible',
  order: 0,
}

function rootListingFor(request: ListDirRequest): DirectoryEntry[] {
  return ROOT_LISTINGS_BY_SORT_AND_FILTER[request.sortKey]?.[request.filter] ?? []
}

function createDirResponse(request: ListDirRequest): ListDirResponse {
  const isRootPath = ROOT_PATHS.has(request.path)
  const entries = isRootPath ? rootListingFor(request) : []
  return { path: request.path, entries: entries }
}

function installListDirOverride() {
  ipc.override('list_dir', createDirResponse)
  ipc.override('list_tree_children', (request) => ({ path: request.path, children: [] }))
}

function sessionFromListing(request: BeginNavigationRequest) {
  const listing = createDirResponse({ path: request.path, ...request.view })
  return beginSessionResponse({
    paneId: request.paneId,
    tabId: request.tabId,
    path: request.path,
    entries: listing.entries,
  })
}

function thumbnailReadyEvent(candidate: ThumbnailCandidateRequest): ThumbnailResultEvent[] {
  return [
    {
      paneId: 'left',
      tabId: THUMBNAIL_TAB_ID,
      path: OMEGA_HOME,
      generation: 1,
      fingerprintPath: candidate.path,
      modifiedUnixSeconds: candidate.modifiedUnixSeconds,
      sizeBytes: candidate.sizeBytes,
      state: 'ready',
      quality: 'high',
      dataUrl: THUMBNAIL_DATA_URL,
    },
  ]
}

function trackAnimationFrames() {
  const frames = captureAnimationFrames()
  onTestFinished(frames.restore)
  return frames
}

function fillerEntries(count: number) {
  return Array.from({ length: count }, (_, index) =>
    directoryNamed(`Filler-${index}`, `filler-${index}`),
  )
}

function directoryNamed(name: string, id: string): DirectoryEntry {
  return { ...media, id: id, name: name, path: windowsChildPath(OMEGA_HOME, name) }
}

function stitchedListingFor(path: string): Omit<SessionListingSpec, 'path'> {
  const firstPageRows = [documents, media, ...fillerEntries(FIRST_PAGE_FILLER_COUNT)]
  const stitchedTotalRows = firstPageRows.length + 1
  const listingsByPath: Record<string, Omit<SessionListingSpec, 'path'>> = {
    [OMEGA_HOME]: { entries: firstPageRows, totalRows: stitchedTotalRows },
  }
  return listingsByPath[path] ?? { entries: [], totalRows: 0 }
}

function dispatchMouseUp(button: number) {
  act(() => {
    window.dispatchEvent(new MouseEvent('mouseup', { button }))
  })
}

async function setVisibleThumbnailCandidate(candidate: ThumbnailCandidateRequest) {
  await act(async () => {
    await useThumbnailStore
      .getState()
      .setVisibleCandidates(
        { paneId: 'left', tabId: THUMBNAIL_TAB_ID, path: OMEGA_HOME, mode: 'thumbnails' },
        [candidate],
      )
  })
}

describe('App', () => {
  it('subscribes to thumbnail batches and applies a burst on one animation frame', async () => {
    installListDirOverride()
    const frames = trackAnimationFrames()
    renderApp()
    await screen.findByLabelText(LEFT_PANE_LABEL)
    await waitFor(() => expect(ipc.listenerCount('thumbnail://state')).toBeGreaterThan(0))
    const requestedBeforeBatch = frames.requestedCount()
    await setVisibleThumbnailCandidate(reportThumbnailCandidate)

    await act(async () => {
      ipc.emit('thumbnail://state', thumbnailReadyEvent(reportThumbnailCandidate))
    })

    expect(useThumbnailStore.getState().getRecord(reportThumbnailCandidate)).toBeUndefined()
    expect(frames.requestedCount()).toBe(requestedBeforeBatch + 1)
    await act(async () => {
      frames.runRequestedSince(requestedBeforeBatch)
    })
    expect(useThumbnailStore.getState().getRecord(reportThumbnailCandidate)?.state).toBe('ready')
  })

  it('stops scheduling thumbnail frames once the app unmounts', async () => {
    installListDirOverride()
    const frames = trackAnimationFrames()
    const { unmount } = renderApp()
    await waitFor(() => expect(ipc.listenerCount('thumbnail://state')).toBeGreaterThan(0))

    unmount()
    await waitFor(() => expect(ipc.listenerCount('thumbnail://state')).toBe(0))
    const requestedAfterUnmount = frames.requestedCount()
    await act(async () => {
      ipc.emit('thumbnail://state', thumbnailReadyEvent(reportThumbnailCandidate))
    })

    expect(frames.requestedCount()).toBe(requestedAfterUnmount)
  })

  it('subscribes to folder-size status before its single initial fetch', async () => {
    installListDirOverride()
    const listenersAtFetch: number[] = []
    ipc.override('folder_size_index_status', () => {
      listenersAtFetch.push(ipc.listenerCount('size://index-status'))
      return macIndexStatus({ state: 'indexing', itemsScanned: 3 })
    })
    renderApp()

    await waitFor(() => {
      expect(usePanesStore.getState().folderSizeIndexStatus?.state).toBe('indexing')
    })
    expect(listenersAtFetch).toEqual([1])

    act(() => {
      ipc.emit('size://index-status', macIndexStatus())
    })
    expect(usePanesStore.getState().folderSizeIndexStatus?.state).toBe('upToDate')
    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)
    expect(listenersAtFetch).toEqual([1])
  })

  it('renders both panes and the shared tree from IPC-backed data', async () => {
    installListDirOverride()
    renderApp()

    expect(await screen.findByLabelText(LEFT_PANE_LABEL)).toBeInTheDocument()
    expect(await screen.findByLabelText(RIGHT_PANE_LABEL)).toBeInTheDocument()
    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)
    await waitFor(() => expect(ipc.listenerCount('size://state')).toBeGreaterThan(0))
  })

  it('drives the initial listing and pane navigation entirely through the v2 directory-session commands, never the v1 start_list_dir/dir://list-chunk path', async () => {
    installListDirOverride()
    const beginDirectorySession = vi.fn(sessionFromListing)
    ipc.override('begin_directory_session', beginDirectorySession)

    renderApp()

    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)

    await act(async () => {
      await usePanesStore.getState().navigatePane('left', PROJECTS_ROOT)
    })

    expect(beginDirectorySession).toHaveBeenCalledWith(
      expect.objectContaining({ paneId: 'left', path: PROJECTS_ROOT }),
    )
  })

  it('toggles theme via the command bar button', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    installListDirOverride()
    renderApp()

    const toggle = await screen.findByRole('button', { name: 'Light theme' })
    expect(document.documentElement).toHaveClass('dark')

    await user.click(toggle)

    expect(document.documentElement).not.toHaveClass('dark')
    await waitFor(() => {
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({
            theme: 'light',
          }),
        }),
      )
    })
  })

  it('migrates a stale F5 refresh config and keeps F5 mapped to confirmed copy between panes', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    const startOp = vi.fn(() => 'op-1')
    ipc.override('load_config', { ...fixtures.load_config, keybindings: { refresh: ['F5'] } })
    ipc.override('start_op', startOp)
    installListDirOverride()
    renderApp()

    const leftPane = await screen.findByLabelText(LEFT_PANE_LABEL)
    await waitForRowInPane(LEFT_PANE_LABEL, report.name)
    await waitFor(() => expect(ipc.listenerCount('icon://state')).toBeGreaterThan(0))

    leftPane.focus()
    await user.keyboard('{ArrowDown}{ArrowDown}{F5}')
    const copyDialog = screen.getByRole('dialog', { name: 'Confirm copy' })
    expect(copyDialog).toBeInTheDocument()
    expect(within(copyDialog).getByText(OMEGA_HOME)).toBeInTheDocument()
    expect(within(copyDialog).getByText(PROJECTS_ROOT)).toBeInTheDocument()
    expect(within(copyDialog).getByText(/^Report\.txt · /)).toBeInTheDocument()
    expect(startOp).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Copy' }))

    expect(startOp).toHaveBeenCalledWith({
      kind: 'copy',
      destinationDir: PROJECTS_ROOT,
      items: [
        {
          sourcePath: report.path,
          name: report.name,
          sizeBytes: report.sizeBytes,
        },
      ],
    })

    await waitFor(() => {
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({
            keybindings: expect.objectContaining({
              refresh: ['Ctrl+R'],
              copyToOtherPane: ['F5'],
            }),
          }),
        }),
      )
    })
  })

  it('toggles sorting when a header is clicked', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    const modifiedHeader = await within(screen.getByLabelText(LEFT_PANE_LABEL)).findByRole(
      'button',
      { name: /Modified/i },
    )
    await user.click(modifiedHeader)

    await waitFor(() => {
      const rows = within(screen.getByLabelText(LEFT_PANE_LABEL))
        .getAllByRole('row')
        .filter((row) => row.getAttribute('data-parent-row') !== 'true')
      expect(rows[0]).toHaveTextContent(media.name)
    })
  })

  it('filters the active pane and clears with escape', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    const filter = await screen.findByRole('textbox', { name: 'Left pane filter' })
    await user.type(filter, media.name)

    await waitFor(() => {
      const leftPane = within(screen.getByLabelText(LEFT_PANE_LABEL))
      expect(leftPane.getByText(media.name)).toBeInTheDocument()
      expect(leftPane.queryByText(documents.name)).not.toBeInTheDocument()
    })

    await user.type(filter, '{Escape}')

    await waitFor(() => {
      expect(
        within(screen.getByLabelText(LEFT_PANE_LABEL)).getByText(documents.name),
      ).toBeInTheDocument()
    })
  })

  it('switches the active pane when Tab is pressed', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    const leftPane = await screen.findByLabelText(LEFT_PANE_LABEL)
    const rightPane = await screen.findByLabelText(RIGHT_PANE_LABEL)

    leftPane.focus()
    expect(usePanesStore.getState().activePaneId).toBe('left')

    await user.keyboard('{Tab}')
    expect(usePanesStore.getState().activePaneId).toBe('right')
    expect(document.activeElement).toBe(rightPane)

    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(usePanesStore.getState().activePaneId).toBe('left')
    expect(document.activeElement).toBe(leftPane)
  })

  it('navigates back and forward with the mouse side buttons', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    const leftPane = await screen.findByLabelText(LEFT_PANE_LABEL)
    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)

    const startPath = usePanesStore.getState().panes.left.path
    leftPane.focus()
    await user.keyboard('{Enter}')

    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.path).toBe(DOCUMENTS_PATH)
    })

    dispatchMouseUp(BACK_MOUSE_BUTTON)
    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.path).toBe(startPath)
    })

    dispatchMouseUp(FORWARD_MOUSE_BUTTON)
    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.path).toBe(DOCUMENTS_PATH)
    })
  })

  it('ignores mouse side buttons that are not back/forward', async () => {
    installListDirOverride()
    renderApp()

    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)
    const startPath = usePanesStore.getState().panes.left.path

    dispatchMouseUp(MIDDLE_MOUSE_BUTTON)

    expect(usePanesStore.getState().panes.left.path).toBe(startPath)
  })

  it('supports click, ctrl-click, and shift-click selection', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)
    const documentsRow = requireRowInPane(LEFT_PANE_LABEL, documents.name)
    const mediaRow = requireRowInPane(LEFT_PANE_LABEL, media.name)
    const reportRow = requireRowInPane(LEFT_PANE_LABEL, report.name)

    await user.click(documentsRow)
    await user.keyboard('[ControlLeft>]')
    await user.click(mediaRow)
    await user.keyboard('[/ControlLeft]')
    await user.keyboard('[ShiftLeft>]')
    await user.click(reportRow)
    await user.keyboard('[/ShiftLeft]')

    expect(mediaRow.className).toContain(SELECTED_ROW_CLASSES)
    expect(reportRow.className).toContain(SELECTED_ROW_CLASSES)
  })

  it('renders batched size state updates from the shared IPC event channel', async () => {
    installListDirOverride()
    const frames = trackAnimationFrames()
    renderApp()

    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)

    const requestedBeforeBatch = frames.requestedCount()
    act(() => {
      ipc.emit('size://state', [
        { path: DOCUMENTS_PATH, state: 'calculating', source: 'everything', sizeBytes: null },
        { path: DOCUMENTS_PATH, state: 'ready', source: 'everything', sizeBytes: 4096 },
      ])
    })
    await act(async () => {
      frames.runRequestedSince(requestedBeforeBatch)
    })

    await waitForRowInPane(LEFT_PANE_LABEL, '4.0 KB')
  })

  it('applies a batched icon://state event, patching every matched entry from one array payload', async () => {
    installListDirOverride()
    const frames = trackAnimationFrames()
    renderApp()

    await waitFor(() => {
      expect(getRowInPane(LEFT_PANE_LABEL, documents.name)).toBeTruthy()
      expect(getRowInPane(LEFT_PANE_LABEL, report.name)).toBeTruthy()
    })
    await waitFor(() => expect(ipc.listenerCount('icon://state')).toBeGreaterThan(0))

    const requestedBeforeBatch = frames.requestedCount()
    act(() => {
      ipc.emit('icon://state', [{ path: report.path, iconDataUrl: REPORT_ICON_DATA_URL }])
    })
    await act(async () => {
      frames.runRequestedSince(requestedBeforeBatch)
    })

    await waitFor(() => {
      const row = getRowInPane(LEFT_PANE_LABEL, report.name)
      const icon = row?.querySelector(`img[src="${REPORT_ICON_DATA_URL}"]`)
      expect(icon).toBeTruthy()
    })
  })

  it('updates the tree when mounted volumes are added or removed', async () => {
    installListDirOverride()
    renderApp()

    expect(await screen.findByRole('button', { name: 'Windows (C:)' })).toBeInTheDocument()
    expect(await screen.findByLabelText('Toggle Windows (C:)')).toBeInTheDocument()
    expect(
      screen.getByLabelText('Toggle Windows (C:)').closest('[role="treeitem"]'),
    ).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByRole('button', { name: 'Archive (Y:)' })).not.toBeInTheDocument()

    act(() => {
      ipc.emit('volumes://changed', {
        volumes: [
          volumeInfo(),
          volumeInfo({ mountRoot: 'Y:\\', label: 'Archive', isNetwork: true }),
        ],
      })
    })

    expect(await screen.findByRole('button', { name: 'Archive (Y:)' })).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Projects (D:)' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'USB Stick (E:)' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Share (Z:)' })).not.toBeInTheDocument()
    })
  })

  it('stitches a second v2 range page onto the initial listing (v2 seekable session)', async () => {
    ipc.override('list_tree_children', (request) => ({ path: request.path, children: [] }))
    ipc.override('begin_directory_session', (request) =>
      beginSessionResponse({
        paneId: request.paneId,
        tabId: request.tabId,
        path: request.path,
        baseline: sessionBaseline({
          sessionId: STITCHED_SESSION_ID,
          navigationRevision: STITCHED_SESSION_ID,
        }),
        ...stitchedListingFor(request.path),
      }),
    )
    ipc.override('get_directory_session_range', (request) => ({
      baseline: request.baseline,
      totalRows: SESSION_PAGE_SIZE + 1,
      page: { pageIndex: request.pageIndex, entries: [report] },
    }))
    renderApp()

    await waitFor(() => {
      expect(getRowInPane(LEFT_PANE_LABEL, documents.name)).toBeTruthy()
      expect(getRowInPane(LEFT_PANE_LABEL, media.name)).toBeTruthy()
    })
    await waitFor(() => {
      expect(
        usePanesStore.getState().panes.left.entries.some((entry) => entry.name === report.name),
      ).toBe(true)
    })
  })

  it('shows a copy conflict application-wide instead of scoped to a single pane', async () => {
    const user = userEvent.setup()
    const resolveSpy = vi.fn(() => undefined)
    installListDirOverride()
    ipc.override('resolve_conflict', resolveSpy)
    renderApp()

    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)

    act(() => {
      useQueueStore.setState({
        conflicts: {
          'op-1': {
            operationId: 'op-1',
            sourcePath: 'C:\\src\\a.txt',
            destinationPath: 'D:\\dst\\a.txt',
            name: 'a.txt',
          },
        },
        order: ['op-1'],
      })
    })

    const dialog = await screen.findByRole('dialog', { name: 'Resolve file conflict' })
    expect(screen.getByLabelText(LEFT_PANE_LABEL)).not.toContainElement(dialog)
    expect(screen.getByLabelText(RIGHT_PANE_LABEL)).not.toContainElement(dialog)

    await user.keyboard('{Enter}')
    expect(resolveSpy).toHaveBeenCalled()
  })
})
