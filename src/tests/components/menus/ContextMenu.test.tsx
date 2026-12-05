import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ContextMenu } from '@/components/menus/ContextMenu'
import {
  commandContextAction,
  noopContextAction,
  type ContextMenuAction,
} from '@/lib/context-menu/context-menu-actions'
import { ipc } from '@/tests/ipc-mock'
import type {
  ContextMenuActionRow,
  ContextMenuDocument,
  ContextMenuNativeRequest,
  ContextMenuRowItem,
  ContextMenuSection,
  ContextMenuStripItem,
  ContextMenuSubmenuRow,
  ContextMenuSubmenuRowItem,
} from '@/lib/types/context-menu'
import type { LoadNativeMenuRequest, LoadNativeMenuResponse } from '@/lib/types/ipc'
import { clipboardEntries, useClipboardStore } from '@/stores/clipboard-store'
import { useContextMenuStore } from '@/stores/context-menu-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { requireDefined } from '@/tests/utils/assertions'
import { createDeferred } from '@/tests/utils/deferred'
import { setViewport } from '@/tests/utils/dom-stubs'
import { fileEntry as fileEntryAt } from '@/tests/utils/entry-fixtures'
import { OMEGA_HOME, windowsChildPath } from '@/tests/utils/fixture-constants'
import { nativeMenuItem } from '@/tests/utils/native-menu-fixtures'
import { resetAppStores, setPaneState } from '@/tests/utils/stores'

type StripIconName = 'copy' | 'cut'

const NATIVE_SECTION_ID = 'native-extras'
const NATIVE_PLACEHOLDER_DELAY_MS = 1000
const NARROW_VIEWPORT = { width: 320, height: 240 }
const SHORT_VIEWPORT_HEIGHT = 120
const TALL_MENU_ACTION_COUNT = 12
const EMPTY_RECT = DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 })

const STRIP_LABELS: Record<StripIconName, string> = { copy: 'Copy', cut: 'Cut' }

const fileEntry = fileEntryAt(windowsChildPath(OMEGA_HOME, 'Report.txt'), {
  id: 'report',
  sizeBytes: 64,
  typeLabel: 'TXT file',
})

const FIXTURE_NATIVE_ITEMS = [
  nativeMenuItem({
    id: 'fixture-open-with',
    label: 'Open with Fixture',
    canonicalActionKind: 'openWith',
    normalizedVerb: 'OpenWith',
    invokeToken: 'native:fixture-native-request:1',
  }),
  nativeMenuItem({
    id: 'fixture-archive-tools',
    label: 'Fixture archive tools',
    children: [
      nativeMenuItem({
        id: 'fixture-compress',
        label: 'Add to fixture.zip',
        canonicalActionKind: 'compress',
        normalizedVerb: 'compress',
        invokeToken: 'native:fixture-native-request:2',
      }),
      nativeMenuItem({
        id: 'fixture-share-with-team',
        label: 'Share with team',
        normalizedVerb: 'sharewithteam',
        invokeToken: 'native:fixture-native-request:4',
      }),
    ],
  }),
  nativeMenuItem({
    id: 'fixture-open-terminal',
    label: 'Open in Fixture Terminal',
    normalizedVerb: 'openinfixtureterminal',
    invokeToken: 'native:fixture-native-request:5',
  }),
]

function openMenu(menu: Partial<ContextMenuDocument> = {}) {
  useContextMenuStore.getState().openMenu({
    paneId: 'left',
    x: 24,
    y: 48,
    title: 'Report.txt',
    topStrip: [],
    sections: [],
    nativeRequest: null,
    nativeSectionId: null,
    ...menu,
  })
}

function actionRow(
  id: string,
  label: string,
  extra: Partial<ContextMenuActionRow> = {},
): ContextMenuActionRow {
  return {
    id: id,
    kind: 'action',
    label: label,
    owner: 'app',
    action: noopContextAction(id),
    ...extra,
  }
}

function section(id: string, rows: ContextMenuRowItem[]): ContextMenuSection {
  return { id: id, rows: rows }
}

function submenuItem(
  id: string,
  label: string,
  extra: Partial<ContextMenuSubmenuRow> = {},
): ContextMenuSubmenuRow {
  return { id: id, label: label, owner: 'app', action: noopContextAction(id), ...extra }
}

function toolsSubmenu(rows: ContextMenuSubmenuRow[]): ContextMenuSubmenuRowItem {
  return {
    id: 'tools',
    kind: 'submenu',
    label: 'Tools',
    owner: 'app',
    children: { id: 'tools-panel', rows: rows },
  }
}

function stripItem(iconName: StripIconName, action: ContextMenuAction): ContextMenuStripItem {
  return {
    id: `strip-${iconName}`,
    label: STRIP_LABELS[iconName],
    owner: 'app',
    icon: { kind: 'app', name: iconName },
    action: action,
  }
}

function fileNativeRequest(path: string): ContextMenuNativeRequest {
  return {
    targetKind: 'file',
    targetPath: path,
    folderPath: OMEGA_HOME,
    selectedPaths: [path],
  }
}

function openNativeMenuFor(title: string, path: string) {
  openMenu({
    title: title,
    sections: [section('footer', [])],
    nativeRequest: fileNativeRequest(path),
    nativeSectionId: NATIVE_SECTION_ID,
  })
}

function nativeResponse(requestId: string, label: string): LoadNativeMenuResponse {
  return {
    requestId: requestId,
    items: [
      nativeMenuItem({
        id: `${requestId}-terminal`,
        label: label,
        invokeToken: `native:${requestId}:1`,
      }),
    ],
  }
}

function isToolsMenuItem(element: HTMLElement) {
  const isMenuItem = element.getAttribute('role') === 'menuitem'
  return isMenuItem && Boolean(element.textContent?.includes('Tools'))
}

function isMenuLabelled(element: HTMLElement, label: string) {
  const isMenu = element.getAttribute('role') === 'menu'
  return isMenu && element.getAttribute('aria-label') === label
}

function stubElementRects(rectFor: (element: HTMLElement) => DOMRect) {
  const rectSpy = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function measured(this: HTMLElement) {
      return rectFor(this)
    })
  onTestFinished(() => rectSpy.mockRestore())
}

describe('ContextMenu', () => {
  beforeEach(() => {
    resetAppStores()
    useContextMenuStore.getState().closeMenu()
    useClipboardStore.getState().clearClipboard()
    useInlineRenameStore.getState().reset()
    setPaneState('left', { path: OMEGA_HOME, entries: [fileEntry], focusedEntryId: fileEntry.id })
  })

  it('renders quick actions, grouped rows, and starts keyboard activation on the first enabled strip action', () => {
    openMenu({
      topStrip: [
        {
          id: 'strip-hidden',
          label: 'Hidden action',
          owner: 'app',
          icon: { kind: 'app', name: 'cut' },
          hidden: true,
          action: noopContextAction('hidden'),
        },
        stripItem('copy', commandContextAction('copy', fileEntry.id)),
      ],
      sections: [
        section('primary', [actionRow('open', 'Open', { shortcut: 'Enter', strong: true })]),
        section('footer', [actionRow('refresh', 'Refresh')]),
      ],
    })

    render(<ContextMenu />)

    const menu = screen.getByRole('menu', { name: 'Report.txt' })
    expect(screen.getByRole('menuitem', { name: 'Copy' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Hidden action' })).not.toBeInTheDocument()
    expect(screen.getByText('Open')).toBeInTheDocument()
    expect(screen.getByText('Enter')).toBeInTheDocument()

    fireEvent.keyDown(menu, { key: 'Enter' })

    expect(clipboardEntries(useClipboardStore.getState().snapshot)).toEqual([fileEntry])
    expect(useContextMenuStore.getState().menu).toBeNull()
  })

  it('supports Home and End movement plus one-level submenu open and close state', () => {
    openMenu({
      topStrip: [stripItem('copy', noopContextAction('copy'))],
      sections: [
        section('primary', [
          actionRow('open', 'Open'),
          toolsSubmenu([
            submenuItem('tools-disabled', 'Disabled tool', { disabled: true }),
            submenuItem('tools-share', 'Share placeholder'),
          ]),
          actionRow('refresh', 'Refresh'),
        ]),
      ],
    })

    render(<ContextMenu />)
    const menu = screen.getByRole('menu', { name: 'Report.txt' })

    fireEvent.keyDown(menu, { key: 'End' })
    expect(useContextMenuStore.getState().activeItemId).toBe('refresh')

    fireEvent.keyDown(menu, { key: 'Home' })
    expect(useContextMenuStore.getState().activeItemId).toBe('strip-copy')

    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    fireEvent.keyDown(menu, { key: 'ArrowDown' })
    expect(useContextMenuStore.getState().activeItemId).toBe('tools')

    fireEvent.keyDown(menu, { key: 'ArrowRight' })
    expect(useContextMenuStore.getState().openSubmenuId).toBe('tools')
    expect(useContextMenuStore.getState().activeItemId).toBe('tools-share')
    expect(screen.getByRole('menuitem', { name: 'Share placeholder' })).toBeInTheDocument()

    fireEvent.keyDown(menu, { key: 'ArrowLeft' })
    expect(useContextMenuStore.getState().openSubmenuId).toBeNull()
    expect(useContextMenuStore.getState().activeItemId).toBe('tools')
    expect(useContextMenuStore.getState().menu).not.toBeNull()

    fireEvent.keyDown(menu, { key: 'Escape' })
    expect(useContextMenuStore.getState().menu).toBeNull()
  })

  it('activates enabled items by click, ignores disabled clicks, and closes on backdrop press', async () => {
    const user = userEvent.setup()

    openMenu({
      sections: [
        section('primary', [
          actionRow('disabled', 'Disabled item', { disabled: true }),
          actionRow('rename', 'Rename', { action: commandContextAction('rename', fileEntry.id) }),
        ]),
      ],
    })

    const { rerender } = render(<ContextMenu />)

    await user.click(screen.getByRole('menuitem', { name: 'Disabled item' }))
    expect(useInlineRenameStore.getState().rename).toBeNull()
    expect(useContextMenuStore.getState().menu).not.toBeNull()

    await user.click(screen.getByRole('menuitem', { name: 'Rename' }))
    expect(useInlineRenameStore.getState().rename?.entryId).toBe(fileEntry.id)
    expect(useContextMenuStore.getState().menu).toBeNull()

    act(() => {
      openMenu({
        sections: [section('primary', [actionRow('open', 'Open')])],
      })
    })
    rerender(<ContextMenu />)
    fireEvent.mouseDown(
      requireDefined(
        screen.getByRole('menu', { name: 'Report.txt' }).parentElement,
        'context menu container',
      ),
    )
    expect(useContextMenuStore.getState().menu).toBeNull()
  })

  it('activates top-strip Copy and Cut for the targeted row', async () => {
    const user = userEvent.setup()

    openMenu({
      topStrip: [
        stripItem('copy', commandContextAction('copy', fileEntry.id)),
        stripItem('cut', commandContextAction('cut', fileEntry.id)),
      ],
    })

    const view = render(<ContextMenu />)

    await user.click(screen.getByRole('menuitem', { name: 'Copy' }))
    expect(useClipboardStore.getState().snapshot).toMatchObject({
      mode: 'copy',
      sourcePaneId: 'left',
      entries: [{ id: fileEntry.id }],
    })

    act(() => {
      openMenu({
        topStrip: [
          stripItem('copy', commandContextAction('copy', fileEntry.id)),
          stripItem('cut', commandContextAction('cut', fileEntry.id)),
        ],
      })
    })
    view.rerender(<ContextMenu />)

    await user.click(screen.getByRole('menuitem', { name: 'Cut' }))
    expect(useClipboardStore.getState().snapshot).toMatchObject({
      mode: 'move',
      sourcePaneId: 'left',
      entries: [{ id: fileEntry.id }],
    })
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

  it('hydrates native rows asynchronously, dedupes app-owned overlaps, and invokes loaded leaf actions', async () => {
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

    expect(
      await screen.findByRole('menuitem', { name: 'Open in Fixture Terminal' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Open with Fixture' })).not.toBeInTheDocument()

    await user.hover(screen.getByRole('menuitem', { name: 'Fixture archive tools' }))
    expect(screen.getByRole('menuitem', { name: 'Share with team' })).toBeInTheDocument()

    await user.click(screen.getByRole('menuitem', { name: 'Open in Fixture Terminal' }))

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

  it('clamps submenu panels into the viewport and falls back to the left side when needed', async () => {
    const user = userEvent.setup()
    onTestFinished(setViewport(NARROW_VIEWPORT.width, NARROW_VIEWPORT.height))
    stubElementRects((element) => {
      if (isToolsMenuItem(element)) {
        return DOMRect.fromRect({ x: 220, y: 196, width: 80, height: 28 })
      }
      if (isMenuLabelled(element, 'Tools')) {
        return DOMRect.fromRect({ x: 0, y: 0, width: 256, height: 96 })
      }
      return EMPTY_RECT
    })

    openMenu({
      sections: [
        section('primary', [toolsSubmenu([submenuItem('tools-share', 'Share placeholder')])]),
      ],
    })

    render(<ContextMenu />)
    await user.hover(screen.getByRole('menuitem', { name: 'Tools' }))

    const submenu = screen.getByRole('menu', { name: 'Tools' })
    expect(submenu.style.visibility).not.toBe('hidden')
    expect(submenu.style.left).toBe('8px')
    expect(submenu.style.top).toBe('136px')
    expect(submenu.style.height).toBe('96px')
    expect(submenu.style.maxHeight).toBe('224px')
    expect(screen.getByTestId('context-submenu-scroll-body')).toHaveClass('overflow-y-auto')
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

  it('keeps the quick-action strip fixed while the rest of a tall menu scrolls', () => {
    onTestFinished(setViewport(window.innerWidth, SHORT_VIEWPORT_HEIGHT))
    stubElementRects((element) => {
      if (isMenuLabelled(element, 'Report.txt')) {
        return DOMRect.fromRect({ x: 0, y: 0, width: 288, height: 260 })
      }
      return EMPTY_RECT
    })

    openMenu({
      topStrip: [stripItem('copy', noopContextAction('copy'))],
      sections: [
        {
          id: 'primary',
          rows: Array.from({ length: TALL_MENU_ACTION_COUNT }, (_, index) => ({
            id: `action-${index}`,
            kind: 'action' as const,
            label: `Action ${index + 1}`,
            owner: 'app' as const,
            action: noopContextAction(`action-${index + 1}`),
          })),
        },
      ],
    })

    render(<ContextMenu />)

    const menu = screen.getByRole('menu', { name: 'Report.txt' })
    expect(menu.style.height).toBe('104px')
    expect(menu.style.maxHeight).toBe('104px')
    expect(screen.getByRole('group', { name: 'Quick actions' })).toBeInTheDocument()
    expect(screen.getByTestId('context-menu-scroll-body')).toHaveClass('overflow-y-auto')
  })
})
