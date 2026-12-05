import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { useTabsStore } from '@/stores/tabs-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { EVERYTHING_INDEX_READY } from '@/tests/utils/index-status-fixtures'
import { fileAt, folderAt, resetPanesStoreTest } from './panes-store-helpers'

describe('panes-store sorting', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('sorts locally without reloading the pane or re-requesting sizes', async () => {
    const listDir = vi.fn(() => ({
      path: TEST_ROOT,
      entries: [
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
        folderAt(windowsChildPath(TEST_ROOT, 'Beta')),
      ],
    }))
    const setTabWatch = vi.fn(() => undefined)
    const requestFolderSizes = vi.fn(() => undefined)
    ipc.override('list_dir', listDir)
    ipc.override('set_tab_watch', setTabWatch)
    ipc.override('request_folder_sizes', requestFolderSizes)
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    listDir.mockClear()
    setTabWatch.mockClear()
    requestFolderSizes.mockClear()

    await usePanesStore.getState().setSort('left', 'name')

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Beta',
      'Alpha',
    ])
    expect(usePanesStore.getState().panes.left.sortDirection).toBe('desc')
    expect(useTabsStore.getState().panes.left.tabs[0]?.sortDirection).toBe('desc')
    expect(listDir).not.toHaveBeenCalled()
    expect(setTabWatch).not.toHaveBeenCalled()
    expect(requestFolderSizes).not.toHaveBeenCalled()
  })

  it('requests normal listings and watches without synchronous item counts', async () => {
    const listDir = vi.fn(() => ({
      path: TEST_ROOT,
      entries: [
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
        fileAt(windowsChildPath(TEST_ROOT, 'Beta')),
      ],
    }))
    const setTabWatch = vi.fn(() => undefined)
    ipc.override('list_dir', listDir)
    ipc.override('set_tab_watch', setTabWatch)

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    expect(listDir).toHaveBeenLastCalledWith(expect.objectContaining({ includeItemCounts: false }))
    expect(setTabWatch).toHaveBeenLastCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({ includeItemCounts: false }),
        seedReference: expect.objectContaining({
          path: TEST_ROOT,
          requestId: expect.any(Number),
          tabId: expect.any(String),
        }),
      }),
    )
  })

  it('sorts by type in both directions locally', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [
        { ...fileAt(windowsChildPath(TEST_ROOT, 'notes.txt')), typeLabel: 'TXT file' },
        { ...fileAt(windowsChildPath(TEST_ROOT, 'archive.zip')), typeLabel: 'ZIP file' },
        { ...fileAt(windowsChildPath(TEST_ROOT, 'app.exe')), typeLabel: 'EXE file' },
      ],
    }))

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().setSort('left', 'type')

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'app.exe',
      'notes.txt',
      'archive.zip',
    ])

    await usePanesStore.getState().setSort('left', 'type')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'archive.zip',
      'notes.txt',
      'app.exe',
    ])
  })

  it('keeps size-sorted panes stable while folder sizes stream in, then re-sorts on demand', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [
        folderAt(windowsChildPath(TEST_ROOT, 'Zulu')),
        folderAt(windowsChildPath(TEST_ROOT, 'Gamma')),
        folderAt(windowsChildPath(TEST_ROOT, 'Beta')),
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
      ],
    }))

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().setSort('left', 'size')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Zulu',
    ])

    usePanesStore.getState().applySizeStates([
      {
        path: windowsChildPath(TEST_ROOT, 'Zulu'),
        state: 'ready',
        source: 'everything',
        sizeBytes: 10,
      },
      {
        path: windowsChildPath(TEST_ROOT, 'Alpha'),
        state: 'ready',
        source: 'everything',
        sizeBytes: 50,
      },
      {
        path: windowsChildPath(TEST_ROOT, 'Beta'),
        state: 'calculating',
        source: 'everything',
        sizeBytes: null,
      },
    ])

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Zulu',
    ])

    await usePanesStore.getState().setSort('left', 'size')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Zulu',
      'Alpha',
      'Beta',
      'Gamma',
    ])
  })
})
