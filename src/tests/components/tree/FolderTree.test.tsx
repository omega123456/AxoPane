import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, onTestFinished, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { ContextMenu } from '@/components/menus/ContextMenu'
import { FolderTree } from '@/components/tree/FolderTree'
import { useContextMenuStore } from '@/stores/context-menu-store'
import { useDragStore } from '@/stores/drag-store'
import { usePanesStore } from '@/stores/panes-store'
import { useConfigStore } from '@/stores/config-store'
import type { VolumeInfo } from '@/lib/types/ipc'
import type { TreeNodeState } from '@/stores/panes/pane-state'
import { requireHtmlElement } from '@/tests/utils/assertions'
import { stubNavigatorPlatform } from '@/tests/utils/dom-stubs'
import { EVERYTHING_INDEX_UNAVAILABLE } from '@/tests/utils/index-status-fixtures'
import { resetAppStores, setPaneState, stubStoreAction } from '@/tests/utils/stores'
import { treeNode, treeOf } from '@/tests/utils/tree-fixtures'
import { volumeInfo } from '@/tests/utils/volume-fixtures'
import { openContextMenuRowLabels } from '@/tests/utils/context-menu'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

const WINDOWS_VOLUMES = [
  volumeInfo(),
  volumeInfo({ mountRoot: 'E:\\', label: 'USB Stick', isRemovable: true }),
  volumeInfo({ mountRoot: 'Z:\\', label: 'Share', isNetwork: true }),
]

const MAC_VOLUMES = [
  volumeInfo({ mountRoot: '/', label: 'Macintosh HD' }),
  volumeInfo({ mountRoot: '/Volumes/Untitled', label: 'Untitled', isRemovable: true }),
]
const SCROLL_PAST_CHAIN_PX = 420

function treeRow(label: string) {
  return requireHtmlElement(
    screen.getByText(label, { selector: 'span' }).closest('[data-tree-row]'),
    `tree row "${label}"`,
  )
}

/** Set the tree's scrollTop and dispatch a scroll event so the pinned overlay recomputes. */
function scrollTreeTo(scrollTop: number) {
  const scroll = screen.getByTestId('folder-tree-scroll')
  scroll.scrollTop = scrollTop
  fireEvent.scroll(scroll)
}

function pinnedRows() {
  return screen.queryAllByTestId('tree-pinned-row')
}

beforeEach(() => {
  resetAppStores()
  useDragStore.getState().end()
  useContextMenuStore.setState({ menu: null })
})

function initializeWithVolumes(sessionPath: string, volumes: VolumeInfo[]) {
  usePanesStore.getState().initialize({
    session: { activePane: 'left', leftPath: sessionPath, rightPath: sessionPath },
    showHiddenFiles: false,
    folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
    volumes: volumes,
  })
}

function seedVolumes() {
  initializeWithVolumes('.', WINDOWS_VOLUMES)
}

function seedMacVolumes() {
  initializeWithVolumes('/', MAC_VOLUMES)
}

function patchedTreeNode(path: string, patch: Partial<TreeNodeState>): TreeNodeState {
  return { ...usePanesStore.getState().treeNodes[path], ...patch }
}

function expandedRoot(rootPath: string, children: string[]) {
  return patchedTreeNode(rootPath, { children: children, expanded: true, loaded: true })
}

function addTreeNodes(...nodes: TreeNodeState[]) {
  usePanesStore.setState((state) => ({ treeNodes: { ...state.treeNodes, ...treeOf(...nodes) } }))
}

describe('FolderTree', () => {
  it('keeps Favourites first and renders an empty folder-only drop target', () => {
    seedVolumes()
    render(<FolderTree />)
    const favourites = screen.getByText('Favourites')
    const drives = screen.getByText('Drives')
    expect(
      favourites.compareDocumentPosition(drives) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(screen.getByText('Drop folders here')).toBeInTheDocument()
  })

  it('navigates, opens tabs, and opens removal actions from favourite shortcuts', async () => {
    const user = userEvent.setup()
    const navigate = vi.fn(() => Promise.resolve())
    const openTab = vi.fn(() => Promise.resolve())
    seedVolumes()
    useConfigStore.setState({ favourites: ['C:\\Users\\Omega\\Documents'] })
    onTestFinished(stubStoreAction(usePanesStore, 'navigatePane', navigate))
    onTestFinished(stubStoreAction(usePanesStore, 'openTabFromPath', openTab))
    render(<FolderTree />)

    const favourite = screen.getByRole('button', { name: 'Documents' })
    await user.click(favourite)
    expect(navigate).toHaveBeenCalledWith('left', 'C:\\Users\\Omega\\Documents')
    await user.pointer({ keys: '[MouseMiddle]', target: favourite })
    expect(openTab).toHaveBeenCalledWith('left', 'C:\\Users\\Omega\\Documents')
    fireEvent.contextMenu(
      requireHtmlElement(favourite.closest('[data-favourite-row]'), 'favourite row'),
    )
    expect(openContextMenuRowLabels()).toContain('Remove from Favourites')
  })

  it('adds only dragged directories and reorders favourite drags without filesystem operations', async () => {
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)
    seedVolumes()
    render(<FolderTree />)
    useDragStore.getState().begin({
      kind: 'file-transfer',
      sourcePaneId: 'left',
      sourceDir: TEST_ROOT,
      items: [
        {
          id: 'dir',
          name: 'Alpha',
          path: windowsChildPath(TEST_ROOT, 'Alpha'),
          isDir: true,
          sizeBytes: null,
        },
        {
          id: 'file',
          name: 'a.txt',
          path: windowsChildPath(TEST_ROOT, 'a.txt'),
          isDir: false,
          sizeBytes: 1,
        },
      ],
    })
    fireEvent.drop(screen.getByText('Drop folders here'), { dataTransfer: { dropEffect: '' } })
    await waitFor(() =>
      expect(useConfigStore.getState().favourites).toEqual([windowsChildPath(TEST_ROOT, 'Alpha')]),
    )
    expect(startOp).not.toHaveBeenCalled()

    await act(async () =>
      useConfigStore.getState().addFavourite(windowsChildPath(TEST_ROOT, 'Beta')),
    )
    useDragStore.getState().begin({ kind: 'favourite', path: windowsChildPath(TEST_ROOT, 'Beta') })
    fireEvent.drop(
      requireHtmlElement(
        screen.getByRole('button', { name: 'Alpha' }).closest('[data-favourite-row]'),
        'favourite row',
      ),
      { dataTransfer: { dropEffect: '' } },
    )
    await waitFor(() =>
      expect(useConfigStore.getState().favourites).toEqual([
        windowsChildPath(TEST_ROOT, 'Beta'),
        windowsChildPath(TEST_ROOT, 'Alpha'),
      ]),
    )
    expect(startOp).not.toHaveBeenCalled()
  })

  it('groups volumes under Drives, Removable, and Network headings', () => {
    seedVolumes()
    render(<FolderTree />)

    expect(screen.getByText('Drives')).toBeInTheDocument()
    expect(screen.getByText('Removable')).toBeInTheDocument()
    expect(screen.getByText('Network')).toBeInTheDocument()

    expect(screen.getByText('Windows (C:)')).toBeInTheDocument()
    expect(screen.getByText('USB Stick (E:)')).toBeInTheDocument()
    expect(screen.getByText('Share (Z:)')).toBeInTheDocument()
  })

  it('omits category headings that have no volumes', () => {
    initializeWithVolumes('.', [volumeInfo()])
    render(<FolderTree />)

    expect(screen.getByText('Drives')).toBeInTheDocument()
    expect(screen.queryByText('Removable')).not.toBeInTheDocument()
    expect(screen.queryByText('Network')).not.toBeInTheDocument()
  })

  it('pins the ancestor chain of the active node once scrolled past, leaving siblings unpinned', async () => {
    seedVolumes()
    setPaneState('left', { path: 'C:\\aa\\bb' })
    addTreeNodes(
      expandedRoot('C:\\', ['C:\\aa', 'C:\\cc']),
      treeNode('C:\\aa', { parentPath: 'C:\\', children: ['C:\\aa\\bb'], expanded: true }),
      treeNode('C:\\cc', { parentPath: 'C:\\' }),
      treeNode('C:\\aa\\bb', { parentPath: 'C:\\aa' }),
    )

    render(<FolderTree />)
    await screen.findByText('aa', { selector: 'span' })

    // Nothing is pinned until the chain is actually scrolled past.
    expect(pinnedRows()).toHaveLength(0)

    scrollTreeTo(SCROLL_PAST_CHAIN_PX)

    const pinned = pinnedRows()
    expect(pinned.map((row) => row.textContent)).toEqual(['Windows (C:)', 'aa', 'bb'])

    // Unrelated sibling `cc` is never pinned.
    expect(pinned.some((row) => within(row).queryByText('cc'))).toBe(false)

    // Pinned rows stack from the viewport top: strictly increasing offset and
    // z-index so a deeper ancestor always paints above a shallower one.
    const tops = pinned.map((row) => Number.parseFloat(row.style.top))
    const zIndexes = pinned.map((row) => Number(row.style.zIndex))
    for (let index = 1; index < pinned.length; index += 1) {
      expect(tops[index]).toBeGreaterThan(tops[index - 1])
      expect(zIndexes[index]).toBeGreaterThan(zIndexes[index - 1])
    }

    // The pinned current row (bb) uses the opaque stand-in, not the translucent
    // selection tint, so rows scrolling underneath don't bleed through.
    const bbPinned = pinned[2]
    expect(within(bbPinned).getByText('bb').closest('[data-tree-row]')?.className).toContain(
      'bg-light-tree-current',
    )
  })

  it('renders every visible row in depth-first order, then the trash and other volumes', async () => {
    const user = userEvent.setup()
    seedVolumes()
    setPaneState('left', { path: 'C:\\aa\\bb' })
    addTreeNodes(
      expandedRoot('C:\\', ['C:\\aa', 'C:\\cc']),
      treeNode('C:\\aa', { parentPath: 'C:\\', children: ['C:\\aa\\bb'], expanded: true }),
      treeNode('C:\\aa\\bb', { parentPath: 'C:\\aa' }),
      treeNode('C:\\cc', { parentPath: 'C:\\' }),
    )

    const { container } = render(<FolderTree />)
    await screen.findByText('bb', { selector: 'span' })

    const order = Array.from(container.querySelectorAll('[data-tree-row]')).map((row) =>
      row.getAttribute('data-tree-row'),
    )
    // cc is off the active path, so it folds into one row until revealed.
    expect(order).toEqual(['C:\\', 'C:\\aa', 'C:\\aa\\bb', 'trash', 'E:\\', 'Z:\\'])

    await user.click(screen.getByRole('button', { name: '1 other folder' }))

    const revealed = Array.from(container.querySelectorAll('[data-tree-row]')).map((row) =>
      row.getAttribute('data-tree-row'),
    )
    expect(revealed).toEqual(['C:\\', 'C:\\aa', 'C:\\aa\\bb', 'C:\\cc', 'trash', 'E:\\', 'Z:\\'])
  })

  it('removes collapsed descendants and keeps the pinned overlay out of the macOS scrollbar lane', async () => {
    const user = userEvent.setup()
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedVolumes()
    addTreeNodes(
      expandedRoot('C:\\', ['C:\\aa', 'C:\\cc']),
      treeNode('C:\\aa', { parentPath: 'C:\\', children: ['C:\\aa\\bb'], expanded: true }),
      treeNode('C:\\aa\\bb', { parentPath: 'C:\\aa' }),
      treeNode('C:\\cc', { parentPath: 'C:\\' }),
    )

    render(<FolderTree />)
    expect(await screen.findByText('bb', { selector: 'span' })).toBeInTheDocument()

    const scroll = screen.getByTestId('folder-tree-scroll')
    expect(scroll).toHaveClass('overflow-x-hidden', 'overflow-y-auto', 'overscroll-contain')
    expect(treeRow('Windows (C:)').parentElement).toHaveClass('inset-x-0')

    await user.click(within(treeRow('Windows (C:)')).getByRole('button', { name: /Toggle/ }))

    await waitFor(() => {
      expect(screen.queryByText('aa', { selector: 'span' })).not.toBeInTheDocument()
      expect(screen.queryByText('bb', { selector: 'span' })).not.toBeInTheDocument()
    })
    expect(treeRow('USB Stick (E:)')).toBeInTheDocument()
  })

  it('does not leave /Volumes descendants painted over trash or removable rows on macOS', async () => {
    const user = userEvent.setup()
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedMacVolumes()
    addTreeNodes(
      expandedRoot('/', ['/Volumes', '/var']),
      treeNode('/Volumes', {
        parentPath: '/',
        children: ['/Volumes/AxoPane', '/Volumes/Untitled'],
      }),
      treeNode('/Volumes/AxoPane', { parentPath: '/Volumes' }),
      patchedTreeNode('/Volumes/Untitled', { children: [], expanded: false, loaded: true }),
      treeNode('/var', { parentPath: '/' }),
    )

    render(<FolderTree />)
    expect(screen.queryByText('AxoPane', { selector: 'span' })).not.toBeInTheDocument()

    await user.click(within(treeRow('Volumes')).getByRole('button', { name: /Toggle/ }))

    expect(await screen.findByText('AxoPane', { selector: 'span' })).toBeInTheDocument()
    expect(
      screen.getAllByText('Untitled', { selector: 'span' }).map((node) => node.textContent),
    ).toEqual(['Untitled'])

    await user.click(within(treeRow('Volumes')).getByRole('button', { name: /Toggle/ }))

    await waitFor(() => {
      expect(screen.queryByText('AxoPane', { selector: 'span' })).not.toBeInTheDocument()
      expect(
        screen.getAllByText('Untitled', { selector: 'span' }).map((node) => node.textContent),
      ).toEqual(['Untitled'])
    })
    expect(treeRow('Trash').parentElement).toHaveClass('bg-light-base', 'overflow-hidden')
    expect(treeRow('Untitled').parentElement).toHaveClass('bg-light-base', 'overflow-hidden')
  })

  it('keeps pinned rows out of the macOS overlay-scrollbar lane', async () => {
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedVolumes()
    setPaneState('left', { path: 'C:\\aa' })
    addTreeNodes(expandedRoot('C:\\', ['C:\\aa']), treeNode('C:\\aa', { parentPath: 'C:\\' }))

    render(<FolderTree />)
    await screen.findByText('aa', { selector: 'span' })
    scrollTreeTo(SCROLL_PAST_CHAIN_PX)

    const pinnedOverlay = pinnedRows()[0]?.parentElement
    expect(pinnedOverlay).toHaveClass('right-3')
  })

  it('folds the middle of a very deep path into one row that reveals it', async () => {
    const user = userEvent.setup()
    seedVolumes()
    const names = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8']
    const chain = names.reduce<string[]>(
      (paths, name) => [...paths, `${paths[paths.length - 1].replace(/\\$/, '')}\\${name}`],
      ['C:\\'],
    )
    const [rootPath, ...folderPaths] = chain
    const folderNodes = folderPaths.map((path, index) => {
      const parentPath = chain[index]
      const childPath = folderPaths[index + 1]
      return treeNode(path, {
        parentPath: parentPath,
        children: childPath ? [childPath] : [],
        expanded: childPath !== undefined,
      })
    })
    setPaneState('left', { path: chain[chain.length - 1] })
    addTreeNodes(expandedRoot(rootPath, [folderPaths[0]]), ...folderNodes)

    render(<FolderTree />)
    const levels = await screen.findByRole('button', { name: '2 levels hidden' })
    expect(levels).toHaveAttribute('title', 'l3 › l4')
    expect(screen.queryByText('l3', { selector: 'span' })).not.toBeInTheDocument()

    await user.click(levels)

    expect(await screen.findByText('l3', { selector: 'span' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /levels hidden/ })).not.toBeInTheDocument()
  })

  it('gives every ancestor a distinct pinned slot when many levels are revealed in one jump', async () => {
    // Regression: navigating straight to a deeply nested path reveals every
    // ancestor's tree node in a single state update. Once scrolled past, each
    // pins to its own slot with a strictly increasing offset and z-index so
    // deeper rows never visually collapse onto shallower ones.
    seedVolumes()
    const deepPath = 'C:\\a\\b\\c\\d\\e'
    setPaneState('left', { path: deepPath })
    addTreeNodes(
      expandedRoot('C:\\', ['C:\\a']),
      treeNode('C:\\a', { parentPath: 'C:\\', children: ['C:\\a\\b'], expanded: true }),
      treeNode('C:\\a\\b', { parentPath: 'C:\\a', children: ['C:\\a\\b\\c'], expanded: true }),
      treeNode('C:\\a\\b\\c', {
        parentPath: 'C:\\a\\b',
        children: ['C:\\a\\b\\c\\d'],
        expanded: true,
      }),
      treeNode('C:\\a\\b\\c\\d', {
        parentPath: 'C:\\a\\b\\c',
        children: ['C:\\a\\b\\c\\d\\e'],
        expanded: true,
      }),
      treeNode(deepPath, { parentPath: 'C:\\a\\b\\c\\d' }),
    )

    render(<FolderTree />)
    await screen.findByText('e', { selector: 'span' })

    scrollTreeTo(SCROLL_PAST_CHAIN_PX)

    // The band is capped: the volume root plus the nearest three path folders.
    const pinned = pinnedRows()
    expect(pinned.map((row) => row.textContent)).toEqual(['Windows (C:)', 'c', 'd', 'e'])
    // Pinned rows are visual copies, hidden from assistive tech.
    expect(pinned[0].parentElement).toHaveAttribute('aria-hidden', 'true')

    const tops = pinned.map((row) => Number.parseFloat(row.style.top))
    const zIndexes = pinned.map((row) => Number(row.style.zIndex))
    for (let index = 1; index < pinned.length; index += 1) {
      expect(tops[index]).toBeGreaterThan(tops[index - 1])
      expect(zIndexes[index]).toBeGreaterThan(zIndexes[index - 1])
    }
  })

  it('wires each node row to the store: toggle, navigate, open-tab, and context menu', async () => {
    const user = userEvent.setup()
    const toggle = vi.fn(() => Promise.resolve())
    const navigate = vi.fn(() => Promise.resolve())
    const openTab = vi.fn(() => Promise.resolve())
    seedVolumes()
    onTestFinished(stubStoreAction(usePanesStore, 'toggleTreeNode', toggle))
    onTestFinished(stubStoreAction(usePanesStore, 'navigatePane', navigate))
    onTestFinished(stubStoreAction(usePanesStore, 'openTabFromPath', openTab))
    addTreeNodes(expandedRoot('C:\\', ['C:\\cc']), treeNode('C:\\cc', { parentPath: 'C:\\' }))

    render(<FolderTree />)
    const ccRow = treeRow('cc')

    await user.click(within(ccRow).getByRole('button', { name: 'Toggle cc' }))
    expect(toggle).toHaveBeenCalledWith('C:\\cc')

    await user.click(screen.getByText('cc'))
    expect(navigate).toHaveBeenCalledWith('left', 'C:\\cc')

    await user.pointer({ keys: '[MouseMiddle]', target: screen.getByText('cc') })
    expect(openTab).toHaveBeenCalledWith('left', 'C:\\cc')

    fireEvent.contextMenu(ccRow)
    expect(useContextMenuStore.getState().menu?.title).toBe('cc')
  })

  it('surfaces Eject for a removable drive row on macOS but not for fixed or network rows', () => {
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedVolumes()
    render(
      <>
        <FolderTree />
        <ContextMenu />
      </>,
    )

    fireEvent.contextMenu(treeRow('Windows (C:)'))
    expect(screen.queryByRole('menuitem', { name: 'Eject' })).not.toBeInTheDocument()

    fireEvent.contextMenu(treeRow('Share (Z:)'))
    expect(screen.queryByRole('menuitem', { name: 'Eject' })).not.toBeInTheDocument()

    fireEvent.contextMenu(treeRow('USB Stick (E:)'))
    expect(screen.getByRole('menuitem', { name: 'Eject' })).toBeInTheDocument()
  })

  it('does not surface Eject on Windows (native shell Eject is used instead)', () => {
    onTestFinished(stubNavigatorPlatform('Win32'))
    seedVolumes()
    render(
      <>
        <FolderTree />
        <ContextMenu />
      </>,
    )

    fireEvent.contextMenu(treeRow('USB Stick (E:)'))
    expect(screen.queryByRole('menuitem', { name: 'Eject' })).not.toBeInTheDocument()
  })

  it('accepts an internal drop onto a folder node and enqueues the transfer', async () => {
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)
    seedVolumes()
    addTreeNodes(expandedRoot('C:\\', ['C:\\cc']), treeNode('C:\\cc', { parentPath: 'C:\\' }))
    // A drag originating from a different folder on the same volume.
    useDragStore.getState().begin({
      kind: 'file-transfer',
      sourcePaneId: 'left',
      sourceDir: TEST_ROOT,
      items: [
        {
          id: 'a',
          name: 'Alpha',
          path: windowsChildPath(TEST_ROOT, 'Alpha'),
          isDir: false,
          sizeBytes: 10,
        },
      ],
    })

    render(<FolderTree />)
    const row = treeRow('cc')

    fireEvent.dragOver(row, { dataTransfer: { dropEffect: '' } })
    expect(row).toHaveClass('ring-light-accent dark:ring-dark-accent')

    fireEvent.drop(row, { dataTransfer: { dropEffect: '' } })
    await waitFor(() => {
      expect(startOp).toHaveBeenCalledWith({
        kind: 'move',
        destinationDir: 'C:\\cc',
        items: [{ sourcePath: windowsChildPath(TEST_ROOT, 'Alpha'), name: 'Alpha', sizeBytes: 10 }],
      })
    })
    expect(useDragStore.getState().drag).toBeNull()
  })
})
