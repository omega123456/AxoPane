import { act, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { FilePane } from '@/components/pane/FilePane'
import { VISIBLE_RANGE_REQUEST_DEBOUNCE_MS } from '@/components/pane/use-visible-range-requests'
import { usePanesStore } from '@/stores/panes-store'
import type { WarmNativeMenusRequest } from '@/lib/types/ipc'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { setPaneState } from '@/tests/utils/stores'
import {
  file,
  folder,
  resetFilePaneTestStores,
  restoreRealTimers,
  seedPane,
} from './file-pane-helpers'

beforeEach(() => {
  resetFilePaneTestStores()
})

afterEach(() => {
  restoreRealTimers()
})

describe('FilePane visible-row icon requests', () => {
  it('requests icons for visible, iconless files only, debounced', async () => {
    const requestIcons = vi.fn(() => undefined)
    ipc.override('request_icons', requestIcons)
    seedPane({
      path: TEST_ROOT,
      entries: [folder('Alpha'), file('installer.exe'), file('readme.txt')],
    })

    render(<FilePane paneId="left" />)

    await waitFor(() => {
      expect(requestIcons.mock.calls).toEqual([
        [
          {
            paths: [
              windowsChildPath(TEST_ROOT, 'installer.exe'),
              windowsChildPath(TEST_ROOT, 'readme.txt'),
            ],
          },
        ],
      ])
    })
  })

  it('does not loop forever requesting icons that resolve to null (regression)', async () => {
    // Applying a null-icon result replaces the pane's `entries` array, which
    // re-fires the visible-window effect. Without permanent per-path
    // resolution tracking, that re-fire would re-request the same files
    // forever for any folder mostly made of non-native-icon files.
    const requestIcons = vi.fn(() => undefined)
    ipc.override('request_icons', requestIcons)
    const readmePath = windowsChildPath(TEST_ROOT, 'readme.txt')
    seedPane({
      path: TEST_ROOT,
      entries: [file('readme.txt')],
    })

    render(<FilePane paneId="left" />)

    await waitFor(() => {
      expect(requestIcons.mock.calls).toEqual([[{ paths: [readmePath] }]])
    })
    vi.useFakeTimers()

    act(() => {
      usePanesStore.getState().applyIconStates([{ path: readmePath, iconDataUrl: null }])
    })
    await act(() => vi.advanceTimersByTimeAsync(VISIBLE_RANGE_REQUEST_DEBOUNCE_MS))

    expect(requestIcons.mock.calls).toEqual([[{ paths: [readmePath] }]])
  })
})

describe('FilePane visible-row native-menu warming', () => {
  it('fires one batched warm request for the distinct un-warmed visible types on folder open', async () => {
    const warm = vi.fn<(payload: WarmNativeMenusRequest) => void>(() => undefined)
    ipc.override('warm_native_menus', warm)
    seedPane({
      path: TEST_ROOT,
      entries: [file('a.pdf'), file('b.pdf'), folder('Documents')],
    })

    render(<FilePane paneId="left" />)

    await waitFor(() => {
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
  })

  it('warms only newly revealed types on a visible-range update and never re-warms seen types', async () => {
    const warm = vi.fn<(payload: WarmNativeMenusRequest) => void>(() => undefined)
    ipc.override('warm_native_menus', warm)
    seedPane({
      path: TEST_ROOT,
      entries: [file('a.pdf'), file('b.pdf')],
    })

    const view = render(<FilePane paneId="left" />)

    await waitFor(() => {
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
    })

    warm.mockClear()

    // Reveal a new type (a folder) alongside the already-warmed pdf files.
    setPaneState('left', { entries: [file('a.pdf'), file('b.pdf'), folder('Documents')] })
    view.rerender(<FilePane paneId="left" />)

    await waitFor(() => {
      expect(warm.mock.calls).toEqual([
        [
          {
            requests: [
              expect.objectContaining({
                targetKind: 'folder',
                selectedPaths: [windowsChildPath(TEST_ROOT, 'Documents')],
              }),
            ],
          },
        ],
      ])
    })

    warm.mockClear()
    vi.useFakeTimers()

    view.rerender(<FilePane paneId="left" />)
    await act(() => vi.advanceTimersByTimeAsync(VISIBLE_RANGE_REQUEST_DEBOUNCE_MS))

    expect(warm).not.toHaveBeenCalled()
  })
})
