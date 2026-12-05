import { beforeEach } from 'vitest'
import { commandContextAction, noopContextAction } from '@/lib/context-menu/context-menu-actions'
import { useContextMenuStore } from '@/stores/context-menu-store'

beforeEach(() => {
  useContextMenuStore.getState().closeMenu()
})

describe('context-menu-store', () => {
  it('opens with hidden items removed and focuses the first enabled item', () => {
    useContextMenuStore.getState().openMenu({
      paneId: 'left',
      x: 10,
      y: 20,
      title: 'Entry',
      topStrip: [
        {
          id: 'hidden',
          label: 'Hidden',
          owner: 'app',
          icon: { kind: 'app', name: 'copy' },
          hidden: true,
          action: noopContextAction('hidden'),
        },
      ],
      sections: [
        {
          id: 'primary',
          rows: [
            {
              id: 'disabled',
              kind: 'action',
              label: 'Disabled',
              owner: 'app',
              disabled: true,
              action: noopContextAction('disabled'),
            },
            {
              id: 'open',
              kind: 'action',
              label: 'Open',
              owner: 'app',
              action: noopContextAction('open'),
            },
          ],
        },
      ],
    })

    const state = useContextMenuStore.getState()
    expect(state.menu?.topStrip).toEqual([])
    expect(state.menu?.sections[0]?.rows.map((item) => item.id)).toEqual(['disabled', 'open'])
    expect(state.activeItemId).toBe('open')
  })

  it('wraps active movement across enabled items and skips disabled items', () => {
    useContextMenuStore.getState().openMenu({
      paneId: 'left',
      x: 0,
      y: 0,
      title: 'Entry',
      topStrip: [
        {
          id: 'copy',
          label: 'Copy',
          owner: 'app',
          icon: { kind: 'app', name: 'copy' },
          action: noopContextAction('copy'),
        },
      ],
      sections: [
        {
          id: 'primary',
          rows: [
            {
              id: 'disabled',
              kind: 'action',
              label: 'Disabled',
              owner: 'app',
              disabled: true,
              action: noopContextAction('disabled'),
            },
            {
              id: 'rename',
              kind: 'action',
              label: 'Rename',
              owner: 'app',
              action: noopContextAction('rename'),
            },
          ],
        },
      ],
    })

    useContextMenuStore.getState().moveActive(1)
    expect(useContextMenuStore.getState().activeItemId).toBe('rename')
    useContextMenuStore.getState().moveActive(1)
    expect(useContextMenuStore.getState().activeItemId).toBe('copy')
    useContextMenuStore.getState().moveActive(-1)
    expect(useContextMenuStore.getState().activeItemId).toBe('rename')
  })

  it('does not move or activate when no enabled menu item is available', () => {
    useContextMenuStore.getState().openMenu({
      paneId: 'right',
      x: 0,
      y: 0,
      title: 'Entry',
      topStrip: [],
      sections: [
        {
          id: 'primary',
          rows: [
            {
              id: 'disabled',
              kind: 'action',
              label: 'Disabled',
              owner: 'app',
              disabled: true,
              action: noopContextAction('disabled'),
            },
          ],
        },
      ],
    })

    useContextMenuStore.getState().moveActive(1)
    useContextMenuStore.getState().activateCurrent()

    expect(useContextMenuStore.getState().menu?.sections[0]?.rows.map((row) => row.id)).toEqual([
      'disabled',
    ])
    expect(useContextMenuStore.getState().activeItemId).toBeNull()
  })

  it('opens and closes one submenu branch and dispatches the current command item', () => {
    useContextMenuStore.getState().openMenu({
      paneId: 'left',
      x: 0,
      y: 0,
      title: 'Entry',
      topStrip: [],
      sections: [
        {
          id: 'primary',
          rows: [
            {
              id: 'tools',
              kind: 'submenu',
              label: 'Tools',
              owner: 'app',
              children: {
                id: 'tools-panel',
                rows: [
                  {
                    id: 'share-child',
                    label: 'Share child',
                    owner: 'app',
                    action: noopContextAction('share'),
                  },
                ],
              },
            },
            {
              id: 'settings',
              kind: 'action',
              label: 'Settings',
              owner: 'app',
              action: commandContextAction('showSettings'),
            },
          ],
        },
      ],
    })

    useContextMenuStore.getState().activateCurrent()
    expect(useContextMenuStore.getState().openSubmenuId).toBe('tools')
    expect(useContextMenuStore.getState().activeItemId).toBe('share-child')
    expect(useContextMenuStore.getState().activeSubmenuItemId).toBe('share-child')

    useContextMenuStore.getState().closeSubmenu()
    expect(useContextMenuStore.getState().openSubmenuId).toBeNull()
    expect(useContextMenuStore.getState().activeItemId).toBe('tools')
    expect(useContextMenuStore.getState().activeSubmenuItemId).toBeNull()

    useContextMenuStore.getState().hoverItem('settings')
    useContextMenuStore.getState().activateCurrent()

    expect(useContextMenuStore.getState().menu).toBeNull()
  })
})
