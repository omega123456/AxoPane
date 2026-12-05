import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { useConfigStore } from '@/stores/config-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import {
  EVERYTHING_INDEX_READY,
  EVERYTHING_INDEX_UNAVAILABLE,
} from '@/tests/utils/index-status-fixtures'
import { fileAt, folderAt, resetPanesStoreTest } from './panes-store-helpers'

const EAGER_SIZE_FOLDER_LIMIT = 500
const OVER_EAGER_SIZE_FOLDER_LIMIT = 501

describe('panes-store eager folder sizes', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('requests all direct child directories on open when Everything is available', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      // Rust is the sort authority for list_dir, so the fixture returns
      // entries already in the order the backend would produce.
      entries: [
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
        folderAt(windowsChildPath(TEST_ROOT, 'Bravo')),
        folderAt(windowsChildPath(TEST_ROOT, 'Charlie')),
        fileAt(windowsChildPath(TEST_ROOT, 'notes.txt')),
      ],
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    expect(request).toHaveBeenCalledWith({
      paths: [
        windowsChildPath(TEST_ROOT, 'Alpha'),
        windowsChildPath(TEST_ROOT, 'Bravo'),
        windowsChildPath(TEST_ROOT, 'Charlie'),
      ],
      mode: 'auto',
    })
  })

  it('does not eager-request sizes on open when Everything is unavailable', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    expect(request).not.toHaveBeenCalled()
  })

  it('does not eager-request sizes when auto folder size is disabled, even with Everything available', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
        folderAt(windowsChildPath(TEST_ROOT, 'Beta')),
      ],
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })
    useConfigStore.getState().hydrate({ ...useConfigStore.getState(), autoFolderSize: false })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    expect(request).not.toHaveBeenCalled()
  })

  it('suppresses duplicate eager requests while pending and after terminal size states', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
        folderAt(windowsChildPath(TEST_ROOT, 'Beta')),
      ],
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(request).toHaveBeenCalledWith({
      paths: [windowsChildPath(TEST_ROOT, 'Alpha'), windowsChildPath(TEST_ROOT, 'Beta')],
      mode: 'auto',
    })

    request.mockClear()
    await usePanesStore.getState().reloadPane('left')
    expect(request).not.toHaveBeenCalled()

    usePanesStore.getState().applySizeStates([
      {
        path: windowsChildPath(TEST_ROOT, 'Alpha'),
        state: 'ready',
        source: 'everything',
        sizeBytes: 12,
      },
      {
        path: windowsChildPath(TEST_ROOT, 'Beta'),
        state: 'na',
        source: 'everything',
        sizeBytes: null,
      },
    ])

    request.mockClear()
    await usePanesStore.getState().reloadPane('left')
    expect(request).not.toHaveBeenCalled()
  })

  it('does not retry eager size requests after an error terminal state until explicit refresh', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [folderAt(windowsChildPath(TEST_ROOT, 'Alpha'))],
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(request).toHaveBeenCalledWith({
      paths: [windowsChildPath(TEST_ROOT, 'Alpha')],
      mode: 'auto',
    })

    usePanesStore.getState().applySizeStates([
      {
        path: windowsChildPath(TEST_ROOT, 'Alpha'),
        state: 'error',
        source: 'everything',
        sizeBytes: null,
      },
    ])

    request.mockClear()
    await usePanesStore.getState().reloadPane('left')
    expect(request).not.toHaveBeenCalled()
  })

  it('gates eager sizing on the per-pane 500-folder limit', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', request)
    ipc.override('list_dir', (payload) => ({
      path: payload.path,
      entries: Array.from(
        {
          length:
            payload.path === 'C:\\many' ? OVER_EAGER_SIZE_FOLDER_LIMIT : EAGER_SIZE_FOLDER_LIMIT,
        },
        (_, index) => folderAt(`${payload.path}\\dir-${index}`),
      ),
    }))
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    // Exactly 500 folders is still eagerly sized.
    await usePanesStore.getState().navigatePane('left', 'C:\\few')
    expect(request.mock.calls).toEqual([
      [
        {
          paths: Array.from(
            { length: EAGER_SIZE_FOLDER_LIMIT },
            (_, index) => `C:\\few\\dir-${index}`,
          ),
          mode: 'auto',
        },
      ],
    ])

    // 501 folders crosses the limit, so auto-sizing is suppressed for the pane.
    request.mockClear()
    await usePanesStore.getState().navigatePane('left', 'C:\\many')
    expect(request).not.toHaveBeenCalled()
  })
})
