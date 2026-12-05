import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { useNativeMenuWarmStore } from '@/stores/native-menu-warm-store'
import { TRASH_PATH } from '@/lib/trash'
import type { DirectoryEntry, WarmNativeMenusRequest } from '@/lib/types/ipc'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import { stubNavigatorPlatform, type Restore } from '@/tests/utils/dom-stubs'
import { setPaneState } from '@/tests/utils/stores'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

let restorePlatform: Restore = () => {}

function entryAt(path: string, isDir = false): DirectoryEntry {
  if (isDir) {
    return directoryEntry(path, { iconDataUrl: null, itemCount: 0 })
  }
  return fileEntry(path, { iconDataUrl: null, sizeBytes: 100 })
}

function setPaneEntries(path: string, entries: DirectoryEntry[]) {
  setPaneState('left', { path, entries })
}

beforeEach(() => {
  restorePlatform = stubNavigatorPlatform('Win32')
  useNativeMenuWarmStore.getState().resetWarmedTypeKeys()
  setPaneEntries(TEST_ROOT, [])
})

afterEach(() => {
  restorePlatform()
})

describe('warmVisibleNativeMenus', () => {
  it('fires one warm request per distinct un-warmed type among visible entries', async () => {
    const warm = vi.fn<(payload: WarmNativeMenusRequest) => void>(() => undefined)
    ipc.override('warm_native_menus', warm)
    setPaneEntries(TEST_ROOT, [
      entryAt(windowsChildPath(TEST_ROOT, 'a.pdf')),
      entryAt(windowsChildPath(TEST_ROOT, 'b.pdf')),
      entryAt(windowsChildPath(TEST_ROOT, 'Documents'), true),
    ])

    await useNativeMenuWarmStore
      .getState()
      .warmVisibleNativeMenus('left', [
        windowsChildPath(TEST_ROOT, 'a.pdf'),
        windowsChildPath(TEST_ROOT, 'b.pdf'),
        windowsChildPath(TEST_ROOT, 'Documents'),
      ])

    expect(warm.mock.calls).toEqual([
      [
        {
          requests: [
            expect.objectContaining({
              targetKind: 'file',
              selectedPaths: [windowsChildPath(TEST_ROOT, 'a.pdf')],
            }),
            expect.objectContaining({
              targetKind: 'folder',
              selectedPaths: [windowsChildPath(TEST_ROOT, 'Documents')],
            }),
          ],
        },
      ],
    ])
  })

  it('skips types already warmed this session and dedupes duplicates within a batch', async () => {
    const warm = vi.fn<(payload: WarmNativeMenusRequest) => void>(() => undefined)
    ipc.override('warm_native_menus', warm)
    setPaneEntries(TEST_ROOT, [
      entryAt(windowsChildPath(TEST_ROOT, 'a.pdf')),
      entryAt(windowsChildPath(TEST_ROOT, 'b.pdf')),
    ])

    await useNativeMenuWarmStore
      .getState()
      .warmVisibleNativeMenus('left', [
        windowsChildPath(TEST_ROOT, 'a.pdf'),
        windowsChildPath(TEST_ROOT, 'a.pdf'),
        windowsChildPath(TEST_ROOT, 'b.pdf'),
      ])
    expect(warm.mock.calls).toEqual([
      [
        {
          requests: [
            expect.objectContaining({
              targetKind: 'file',
              selectedPaths: [windowsChildPath(TEST_ROOT, 'a.pdf')],
            }),
          ],
        },
      ],
    ])

    warm.mockClear()
    await useNativeMenuWarmStore
      .getState()
      .warmVisibleNativeMenus('left', [
        windowsChildPath(TEST_ROOT, 'a.pdf'),
        windowsChildPath(TEST_ROOT, 'b.pdf'),
      ])
    expect(warm).not.toHaveBeenCalled()
  })

  it('marks types warmed optimistically before the IPC call resolves', () => {
    ipc.override('warm_native_menus', () => undefined)
    setPaneEntries(TEST_ROOT, [entryAt(windowsChildPath(TEST_ROOT, 'a.pdf'))])

    const promise = useNativeMenuWarmStore
      .getState()
      .warmVisibleNativeMenus('left', [windowsChildPath(TEST_ROOT, 'a.pdf')])
    expect(useNativeMenuWarmStore.getState().warmedTypeKeys['file::pdf']).toBe(true)

    return promise
  })

  it('rolls back the batch keys on a transport error, allowing a later retry', async () => {
    const warm = vi.fn<(payload: WarmNativeMenusRequest) => void>(() => {
      throw new Error('transport failure')
    })
    ipc.override('warm_native_menus', warm)
    setPaneEntries(TEST_ROOT, [entryAt(windowsChildPath(TEST_ROOT, 'a.pdf'))])

    await expect(
      useNativeMenuWarmStore
        .getState()
        .warmVisibleNativeMenus('left', [windowsChildPath(TEST_ROOT, 'a.pdf')]),
    ).rejects.toThrow('transport failure')
    expect(useNativeMenuWarmStore.getState().warmedTypeKeys['file::pdf']).toBeUndefined()

    warm.mockReset()
    warm.mockImplementation(() => undefined)
    await useNativeMenuWarmStore
      .getState()
      .warmVisibleNativeMenus('left', [windowsChildPath(TEST_ROOT, 'a.pdf')])
    expect(warm.mock.calls).toEqual([
      [
        {
          requests: [
            expect.objectContaining({
              targetKind: 'file',
              selectedPaths: [windowsChildPath(TEST_ROOT, 'a.pdf')],
            }),
          ],
        },
      ],
    ])
    expect(useNativeMenuWarmStore.getState().warmedTypeKeys['file::pdf']).toBe(true)
  })

  it('issues zero warm requests on non-Windows platforms', async () => {
    restorePlatform()
    restorePlatform = stubNavigatorPlatform('MacIntel')
    const warm = vi.fn(() => undefined)
    ipc.override('warm_native_menus', warm)
    setPaneEntries(TEST_ROOT, [entryAt(windowsChildPath(TEST_ROOT, 'a.pdf'))])

    await useNativeMenuWarmStore
      .getState()
      .warmVisibleNativeMenus('left', [windowsChildPath(TEST_ROOT, 'a.pdf')])
    expect(warm).not.toHaveBeenCalled()
  })

  it('issues zero warm requests for a trash pane', async () => {
    const warm = vi.fn(() => undefined)
    ipc.override('warm_native_menus', warm)
    setPaneEntries(TRASH_PATH, [entryAt(windowsChildPath(TEST_ROOT, 'a.pdf'))])

    await useNativeMenuWarmStore
      .getState()
      .warmVisibleNativeMenus('left', [windowsChildPath(TEST_ROOT, 'a.pdf')])
    expect(warm).not.toHaveBeenCalled()
  })

  it('ignores paths that no longer resolve to an entry in the pane', async () => {
    const warm = vi.fn(() => undefined)
    ipc.override('warm_native_menus', warm)
    setPaneEntries(TEST_ROOT, [entryAt(windowsChildPath(TEST_ROOT, 'a.pdf'))])

    await useNativeMenuWarmStore
      .getState()
      .warmVisibleNativeMenus('left', [windowsChildPath(TEST_ROOT, 'missing.pdf')])
    expect(warm).not.toHaveBeenCalled()
  })
})
