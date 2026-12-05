import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { fileAt, folderAt, resetPanesStoreTest } from './panes-store-helpers'

const ICON_DATA_URL = 'data:image/png;base64,abc'
const REPEATED_ICON_REQUEST_ATTEMPTS = 5

describe('panes-store icons', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('patches an entry with the resolved icon and clears the pending request', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [fileAt(windowsChildPath(TEST_ROOT, 'installer.exe'))],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    usePanesStore.setState({
      pendingIconRequests: { [windowsChildPath(TEST_ROOT, 'installer.exe')]: true },
    })

    usePanesStore.getState().applyIconStates([
      {
        path: windowsChildPath(TEST_ROOT, 'installer.exe'),
        iconDataUrl: ICON_DATA_URL,
      },
    ])

    const entry = usePanesStore
      .getState()
      .panes.left.entries.find((item) => item.path === windowsChildPath(TEST_ROOT, 'installer.exe'))
    expect(entry?.iconDataUrl).toBe(ICON_DATA_URL)
    expect(
      usePanesStore.getState().pendingIconRequests[windowsChildPath(TEST_ROOT, 'installer.exe')],
    ).toBeUndefined()
  })

  it('hydrates a later pane from the resolved icon cache for the same path', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_icons', request)
    ipc.override('list_dir', (payload) => ({
      path: payload.path,
      entries: [fileAt(`${payload.path}\\installer.exe`)],
    }))

    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    usePanesStore.getState().applyIconStates([
      {
        path: windowsChildPath(TEST_ROOT, 'installer.exe'),
        iconDataUrl: ICON_DATA_URL,
      },
    ])

    await usePanesStore.getState().navigatePane('right', TEST_ROOT)

    const rightEntry = usePanesStore
      .getState()
      .panes.right.entries.find(
        (item) => item.path === windowsChildPath(TEST_ROOT, 'installer.exe'),
      )
    expect(rightEntry?.iconDataUrl).toBe(ICON_DATA_URL)

    await usePanesStore
      .getState()
      .requestVisibleIcons('right', [windowsChildPath(TEST_ROOT, 'installer.exe')])
    expect(request).not.toHaveBeenCalled()
  })

  it('requests icons only for visible, iconless files and dedupes pending requests', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_icons', request)
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [
        folderAt(windowsChildPath(TEST_ROOT, 'Alpha')),
        fileAt(windowsChildPath(TEST_ROOT, 'installer.exe')),
        fileAt(windowsChildPath(TEST_ROOT, 'readme.txt')),
      ],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    await usePanesStore
      .getState()
      .requestVisibleIcons('left', [
        windowsChildPath(TEST_ROOT, 'Alpha'),
        windowsChildPath(TEST_ROOT, 'installer.exe'),
        windowsChildPath(TEST_ROOT, 'readme.txt'),
      ])

    expect(request).toHaveBeenCalledWith({
      paths: [
        windowsChildPath(TEST_ROOT, 'installer.exe'),
        windowsChildPath(TEST_ROOT, 'readme.txt'),
      ],
    })

    request.mockClear()
    await usePanesStore
      .getState()
      .requestVisibleIcons('left', [
        windowsChildPath(TEST_ROOT, 'installer.exe'),
        windowsChildPath(TEST_ROOT, 'readme.txt'),
      ])
    expect(request).not.toHaveBeenCalled()
  })

  it('does not re-request an icon once resolved', async () => {
    const request = vi.fn(() => undefined)
    ipc.override('request_icons', request)
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [fileAt(windowsChildPath(TEST_ROOT, 'installer.exe'))],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    usePanesStore.getState().applyIconStates([
      {
        path: windowsChildPath(TEST_ROOT, 'installer.exe'),
        iconDataUrl: ICON_DATA_URL,
      },
    ])

    await usePanesStore
      .getState()
      .requestVisibleIcons('left', [windowsChildPath(TEST_ROOT, 'installer.exe')])
    expect(request).not.toHaveBeenCalled()
  })

  it('never re-requests a file that resolves to no icon, even repeatedly (regression: infinite request loop)', async () => {
    // Most files never get a native icon (non-Windows, or a Windows
    // extension outside the allowlist), so `iconDataUrl` stays null forever.
    // Treating "still null" as "still needs a request" caused an endless
    // request_icons loop for entire folders like Downloads.
    const request = vi.fn(() => undefined)
    ipc.override('request_icons', request)
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [fileAt(windowsChildPath(TEST_ROOT, 'readme.txt'))],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    await usePanesStore
      .getState()
      .requestVisibleIcons('left', [windowsChildPath(TEST_ROOT, 'readme.txt')])
    expect(request.mock.calls).toEqual([[{ paths: [windowsChildPath(TEST_ROOT, 'readme.txt')] }]])

    usePanesStore.getState().applyIconStates([
      {
        path: windowsChildPath(TEST_ROOT, 'readme.txt'),
        iconDataUrl: null,
      },
    ])
    expect(
      usePanesStore
        .getState()
        .panes.left.entries.find(
          (entry) => entry.path === windowsChildPath(TEST_ROOT, 'readme.txt'),
        )?.iconDataUrl,
    ).toBeNull()

    // Simulate the effect re-firing (e.g. because the entries array reference
    // changed) any number of times: the path must stay resolved.
    for (let attempt = 0; attempt < REPEATED_ICON_REQUEST_ATTEMPTS; attempt += 1) {
      await usePanesStore
        .getState()
        .requestVisibleIcons('left', [windowsChildPath(TEST_ROOT, 'readme.txt')])
    }
    expect(request.mock.calls).toEqual([[{ paths: [windowsChildPath(TEST_ROOT, 'readme.txt')] }]])
  })

  it('applyIconStates is a no-op for an empty batch', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [fileAt(windowsChildPath(TEST_ROOT, 'a.exe'))],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    const panesBefore = usePanesStore.getState().panes
    const resolvedIconPathsBefore = usePanesStore.getState().resolvedIconPaths
    usePanesStore.getState().applyIconStates([])

    expect(usePanesStore.getState().panes).toBe(panesBefore)
    expect(usePanesStore.getState().resolvedIconPaths).toBe(resolvedIconPathsBefore)
  })

  it('applyIconStates batches an entire buffered burst into one panes update, patching every matched entry', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [
        fileAt(windowsChildPath(TEST_ROOT, 'a.exe')),
        fileAt(windowsChildPath(TEST_ROOT, 'b.exe')),
      ],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    usePanesStore.getState().applyIconStates([
      { path: windowsChildPath(TEST_ROOT, 'a.exe'), iconDataUrl: 'data:image/png;base64,aaa' },
      { path: windowsChildPath(TEST_ROOT, 'b.exe'), iconDataUrl: 'data:image/png;base64,bbb' },
    ])

    const entries = usePanesStore.getState().panes.left.entries
    expect(
      entries.find((entry) => entry.path === windowsChildPath(TEST_ROOT, 'a.exe'))?.iconDataUrl,
    ).toBe('data:image/png;base64,aaa')
    expect(
      entries.find((entry) => entry.path === windowsChildPath(TEST_ROOT, 'b.exe'))?.iconDataUrl,
    ).toBe('data:image/png;base64,bbb')
  })

  it('applyIconStates skips a matched entry whose icon is already identical, still updating an unrelated matched entry', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [
        fileAt(windowsChildPath(TEST_ROOT, 'a.exe')),
        fileAt(windowsChildPath(TEST_ROOT, 'b.exe')),
      ],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    usePanesStore
      .getState()
      .applyIconStates([
        { path: windowsChildPath(TEST_ROOT, 'a.exe'), iconDataUrl: 'data:image/png;base64,aaa' },
      ])
    const entriesAfterFirst = usePanesStore.getState().panes.left.entries

    // Re-sending the identical icon for `a.exe` alongside a genuinely new
    // icon for `b.exe` must still patch `b.exe` while leaving `a.exe`'s
    // entry object untouched (exercises the per-event no-op continue).
    usePanesStore.getState().applyIconStates([
      { path: windowsChildPath(TEST_ROOT, 'a.exe'), iconDataUrl: 'data:image/png;base64,aaa' },
      { path: windowsChildPath(TEST_ROOT, 'b.exe'), iconDataUrl: 'data:image/png;base64,bbb' },
    ])

    const entriesAfterSecond = usePanesStore.getState().panes.left.entries
    expect(
      entriesAfterSecond.find((entry) => entry.path === windowsChildPath(TEST_ROOT, 'a.exe')),
    ).toBe(entriesAfterFirst.find((entry) => entry.path === windowsChildPath(TEST_ROOT, 'a.exe')))
    expect(
      entriesAfterSecond.find((entry) => entry.path === windowsChildPath(TEST_ROOT, 'b.exe'))
        ?.iconDataUrl,
    ).toBe('data:image/png;base64,bbb')
  })

  it('applyIconStates leaves the panes reference untouched when no buffered path matches any entry (FR7)', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [fileAt(windowsChildPath(TEST_ROOT, 'a.exe'))],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    const panesBefore = usePanesStore.getState().panes

    usePanesStore.getState().applyIconStates([
      {
        path: windowsChildPath(TEST_ROOT, 'does-not-exist.exe'),
        iconDataUrl: 'data:image/png;base64,zzz',
      },
    ])

    expect(usePanesStore.getState().panes).toBe(panesBefore)
    // Still recorded in the resolved-icon cache so this path is never re-requested.
    expect(
      usePanesStore.getState().resolvedIconPaths[windowsChildPath(TEST_ROOT, 'does-not-exist.exe')],
    ).toBe('data:image/png;base64,zzz')
  })
})
