import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { FolderTree } from '@/components/tree/FolderTree'
import { useDragStore } from '@/stores/drag-store'
import { usePanesStore } from '@/stores/panes-store'
import { useConfigStore } from '@/stores/config-store'
import { requireHtmlElement } from '@/tests/utils/assertions'
import { stubStoreAction } from '@/tests/utils/stores'
import { volumeInfo } from '@/tests/utils/volume-fixtures'
import { openContextMenuRowLabels } from '@/tests/utils/context-menu'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import {
  initializeWithVolumes,
  resetFolderTreeTestStores,
  seedVolumes,
} from './folder-tree-helpers'

describe('FolderTree favourites and volumes', () => {
  beforeEach(() => {
    resetFolderTreeTestStores()
  })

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
})
