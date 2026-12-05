import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { ContextMenu } from '@/components/menus/ContextMenu'
import { FolderTree } from '@/components/tree/FolderTree'
import { useContextMenuStore } from '@/stores/context-menu-store'
import { useDragStore } from '@/stores/drag-store'
import { usePanesStore } from '@/stores/panes-store'
import { stubNavigatorPlatform } from '@/tests/utils/dom-stubs'
import { stubStoreAction } from '@/tests/utils/stores'
import { treeNode } from '@/tests/utils/tree-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import {
  addTreeNodes,
  expandedRoot,
  resetFolderTreeTestStores,
  seedVolumes,
  treeRow,
} from './folder-tree-helpers'

function renderTreeWithContextMenu() {
  render(
    <>
      <FolderTree />
      <ContextMenu />
    </>,
  )
}

describe('FolderTree node rows', () => {
  beforeEach(() => {
    resetFolderTreeTestStores()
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
    renderTreeWithContextMenu()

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
    renderTreeWithContextMenu()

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
