import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { ContextMenu } from '@/components/menus/ContextMenu'
import { commandContextAction, noopContextAction } from '@/lib/context-menu/context-menu-actions'
import { clipboardEntries, useClipboardStore } from '@/stores/clipboard-store'
import { useContextMenuStore } from '@/stores/context-menu-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { requireDefined } from '@/tests/utils/assertions'
import { setViewport } from '@/tests/utils/dom-stubs'
import {
  actionRow,
  EMPTY_RECT,
  fileEntry,
  isMenuLabelled,
  isToolsMenuItem,
  openMenu,
  resetContextMenuTestStores,
  section,
  stripItem,
  stubElementRects,
  submenuItem,
  toolsSubmenu,
} from './menu.fixtures'

const NARROW_VIEWPORT = { width: 320, height: 240 }
const SHORT_VIEWPORT_HEIGHT = 120
const TALL_MENU_ACTION_COUNT = 12

describe('ContextMenu interactions and layout', () => {
  beforeEach(() => {
    resetContextMenuTestStores()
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
