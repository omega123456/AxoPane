import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { SESSION_PAGE_SIZE } from '@/lib/types/ipc'
import { renderApp } from '@/tests/utils/render-app'
import {
  getRowInPane,
  LEFT_PANE_LABEL,
  RIGHT_PANE_LABEL,
  waitForRowInPane,
} from '@/tests/utils/pane-rows'
import { PROJECTS_ROOT } from '@/tests/utils/fixture-constants'
import { macIndexStatus } from '@/tests/utils/index-status-fixtures'
import { volumeInfo } from '@/tests/utils/volume-fixtures'
import { beginSessionResponse, sessionBaseline } from '@/tests/utils/session-fixtures'
import { usePanesStore } from '@/stores/panes-store'
import { useQueueStore } from '@/stores/queue-store'
import { useThumbnailStore } from '@/stores/thumbnail-store'
import {
  documents,
  DOCUMENTS_PATH,
  installListDirOverride,
  media,
  report,
  REPORT_ICON_DATA_URL,
  reportThumbnailCandidate,
  sessionFromListing,
  setVisibleThumbnailCandidate,
  STITCHED_SESSION_ID,
  stitchedListingFor,
  thumbnailReadyEvent,
  trackAnimationFrames,
} from './app-test-helpers'

describe('App events and sessions', () => {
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
