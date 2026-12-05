import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ContextMenu } from '@/components/menus/ContextMenu'
import { ipc } from '@/tests/ipc-mock'
import type { LoadNativeMenuRequest, LoadNativeMenuResponse } from '@/lib/types/ipc'
import { useContextMenuStore } from '@/stores/context-menu-store'
import { createDeferred } from '@/tests/utils/deferred'
import { OMEGA_HOME, windowsChildPath } from '@/tests/utils/fixture-constants'
import { nativeMenuItem } from '@/tests/utils/native-menu-fixtures'
import {
  actionRow,
  fileEntry,
  fileNativeRequest,
  FIXTURE_NATIVE_ITEMS,
  NATIVE_SECTION_ID,
  nativeResponse,
  openMenu,
  openNativeMenuFor,
  resetContextMenuTestStores,
  section,
} from './menu.fixtures'

const NATIVE_PLACEHOLDER_DELAY_MS = 1000

describe('ContextMenu native hydration', () => {
  beforeEach(() => {
    resetContextMenuTestStores()
  })

  it('opens one submenu by pointer and closes the menu before invoking a native child row', async () => {
    const user = userEvent.setup()
    const invokeNative = vi.fn(() => ({ handled: true, message: 'invoked:fixture' }))
    ipc.override('invoke_native_menu_action', invokeNative)

    openMenu({
      sections: [
        {
          id: 'native',
          rows: [
            {
              id: 'native-tools',
              kind: 'submenu',
              label: 'Native tools',
              owner: 'native',
              children: {
                id: 'native-tools-panel',
                rows: [
                  {
                    id: 'native-share',
                    label: 'Share with team',
                    owner: 'native',
                    action: { kind: 'invoke-native', token: 'native:req-1:2' },
                  },
                ],
              },
            },
            {
              id: 'native-leaf',
              kind: 'action',
              label: 'Open in Terminal',
              owner: 'native',
              action: { kind: 'invoke-native', token: 'native:req-1:3' },
            },
          ],
        },
      ],
    })

    render(<ContextMenu />)

    await user.hover(screen.getByRole('menuitem', { name: 'Native tools' }))
    expect(useContextMenuStore.getState().openSubmenuId).toBe('native-tools')

    await user.click(screen.getByRole('menuitem', { name: 'Share with team' }))

    expect(useContextMenuStore.getState().menu).toBeNull()
    expect(invokeNative).toHaveBeenCalledWith({ token: 'native:req-1:2' })
  })

  it('hydrates native rows asynchronously and dedupes app-owned overlaps', async () => {
    const user = userEvent.setup()
    ipc.override('load_native_menu', (payload: LoadNativeMenuRequest) => ({
      requestId: payload.requestId,
      items: FIXTURE_NATIVE_ITEMS,
    }))

    openMenu({
      sections: [
        section('primary', [actionRow('open', 'Open')]),
        section('footer', [actionRow('properties', 'Properties')]),
      ],
      nativeRequest: fileNativeRequest(fileEntry.path),
      nativeSectionId: NATIVE_SECTION_ID,
    })

    render(<ContextMenu />)

    expect(
      await screen.findByRole('menuitem', { name: 'Open in Fixture Terminal' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Open with Fixture' })).not.toBeInTheDocument()

    await user.hover(screen.getByRole('menuitem', { name: 'Fixture archive tools' }))
    expect(screen.getByRole('menuitem', { name: 'Share with team' })).toBeInTheDocument()
  })

  it('invokes hydrated native leaf actions and closes the menu', async () => {
    const user = userEvent.setup()
    const invokeNative = vi.fn(() => ({ handled: true, message: 'invoked:fixture' }))
    ipc.override('invoke_native_menu_action', invokeNative)
    ipc.override('load_native_menu', (payload: LoadNativeMenuRequest) => ({
      requestId: payload.requestId,
      items: FIXTURE_NATIVE_ITEMS,
    }))

    openMenu({
      sections: [
        section('primary', [actionRow('open', 'Open')]),
        section('footer', [actionRow('properties', 'Properties')]),
      ],
      nativeRequest: fileNativeRequest(fileEntry.path),
      nativeSectionId: NATIVE_SECTION_ID,
    })

    render(<ContextMenu />)

    const terminalItem = await screen.findByRole('menuitem', { name: 'Open in Fixture Terminal' })
    await user.click(terminalItem)

    expect(useContextMenuStore.getState().menu).toBeNull()
    expect(invokeNative).toHaveBeenCalledWith({ token: 'native:fixture-native-request:5' })
  })

  it('keeps the native section reserved after the placeholder becomes visible and the load later fails', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const deferred = createDeferred<LoadNativeMenuResponse>()
    void deferred.promise.catch(() => undefined)
    ipc.override('load_native_menu', () => deferred.promise)

    openMenu({
      sections: [
        section('primary', [actionRow('open', 'Open')]),
        section('footer', [actionRow('properties', 'Properties')]),
      ],
      nativeRequest: fileNativeRequest(fileEntry.path),
      nativeSectionId: NATIVE_SECTION_ID,
    })

    const view = render(<ContextMenu />)

    expect(
      screen.queryByRole('status', { name: 'Loading native menu items' }),
    ).not.toBeInTheDocument()

    await act(async () => {
      vi.advanceTimersByTime(NATIVE_PLACEHOLDER_DELAY_MS)
    })

    const status = screen.getByRole('status', { name: 'Loading native menu items' })
    expect(status).toBeInTheDocument()
    expect(status.parentElement?.className).not.toContain('overflow-y-auto')

    await act(async () => {
      deferred.reject(new Error('shell bridge failed'))
      await Promise.resolve()
    })

    expect(
      screen.queryByRole('status', { name: 'Loading native menu items' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Open' })).toBeInTheDocument()
    expect(view.container.querySelector('div[aria-hidden="true"].min-h-24')).not.toBeNull()
  })

  it('keeps native parents visible but disabled when children or invocation cannot be exposed', async () => {
    ipc.override('load_native_menu', (payload: LoadNativeMenuRequest) => ({
      requestId: payload.requestId,
      items: [
        nativeMenuItem({ id: 'native-truncated-parent', label: 'Deep native submenu' }),
        nativeMenuItem({
          id: 'native-terminal',
          label: 'Open in Terminal',
          normalizedVerb: 'openinterminal',
          invokeToken: 'native:fixture-native-request:6',
        }),
      ],
    }))

    openMenu({
      sections: [section('footer', [])],
      nativeRequest: fileNativeRequest(fileEntry.path),
      nativeSectionId: NATIVE_SECTION_ID,
    })

    render(<ContextMenu />)

    expect(await screen.findByRole('menuitem', { name: 'Open in Terminal' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Deep native submenu' })).toBeDisabled()
  })

  it('ignores stale native responses after a newer menu replaces the previous request', async () => {
    const first = createDeferred<LoadNativeMenuResponse>()
    const second = createDeferred<LoadNativeMenuResponse>()
    const requestIds: string[] = []

    ipc.override('load_native_menu', (payload: LoadNativeMenuRequest) => {
      requestIds.push(payload.requestId)
      const pending = requestIds.length === 1 ? first : second
      return pending.promise
    })

    openNativeMenuFor('First item', windowsChildPath(OMEGA_HOME, 'First.txt'))

    const view = render(<ContextMenu />)

    act(() => {
      openNativeMenuFor('Second item', windowsChildPath(OMEGA_HOME, 'Second.txt'))
    })
    view.rerender(<ContextMenu />)

    await waitFor(() => {
      expect(requestIds).toEqual([expect.any(String), expect.any(String)])
    })

    await act(async () => {
      second.resolve(
        nativeResponse(requestIds[1] ?? 'native-request-missing-second', 'Open in Second Terminal'),
      )
      await Promise.resolve()
    })

    expect(
      await screen.findByRole('menuitem', { name: 'Open in Second Terminal' }),
    ).toBeInTheDocument()

    await act(async () => {
      first.resolve(
        nativeResponse(requestIds[0] ?? 'native-request-missing-first', 'Open in First Terminal'),
      )
      await Promise.resolve()
    })

    expect(
      screen.queryByRole('menuitem', { name: 'Open in First Terminal' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Open in Second Terminal' })).toBeInTheDocument()
  })
})
