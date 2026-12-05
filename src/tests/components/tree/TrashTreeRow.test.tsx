import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, afterEach, onTestFinished, vi } from 'vitest'
import { FolderTree } from '@/components/tree/FolderTree'
import { TRASH_PATH } from '@/lib/trash'
import { useContextMenuStore } from '@/stores/context-menu-store'
import { usePanesStore } from '@/stores/panes-store'
import { EVERYTHING_INDEX_UNAVAILABLE } from '@/tests/utils/index-status-fixtures'
import { createPlatformStub } from '@/tests/utils/dom-stubs'
import { resetAppStores, stubStoreAction } from '@/tests/utils/stores'
import { volumeInfo } from '@/tests/utils/volume-fixtures'
import { openContextMenuRowLabels } from '@/tests/utils/context-menu'

const platform = createPlatformStub()

beforeEach(() => {
  resetAppStores()
  useContextMenuStore.setState({ menu: null })
  platform.set('Win32')
  usePanesStore.getState().initialize({
    session: { activePane: 'left', leftPath: '.', rightPath: '.' },
    showHiddenFiles: false,
    folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
    volumes: [volumeInfo()],
  })
})

afterEach(() => {
  platform.restore()
})

describe('TrashTreeRow', () => {
  it('renders "Recycle Bin" on Windows', () => {
    render(<FolderTree />)
    expect(screen.getByText('Recycle Bin')).toBeInTheDocument()
  })

  it('renders "Trash" on macOS', () => {
    platform.set('MacIntel')
    render(<FolderTree />)
    expect(screen.getByText('Trash')).toBeInTheDocument()
  })

  it('navigates the active pane to the trash sentinel path on click', async () => {
    const user = userEvent.setup()
    render(<FolderTree />)

    await user.click(screen.getByText('Recycle Bin'))

    expect(usePanesStore.getState().panes.left.path).toBe(TRASH_PATH)
  })

  it('opens the trash in a new tab on the active pane via middle-click', async () => {
    const user = userEvent.setup()
    const openTab = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'openTabFromPath', openTab))
    render(<FolderTree />)

    await user.pointer({ keys: '[MouseMiddle]', target: screen.getByText('Recycle Bin') })

    expect(openTab).toHaveBeenCalledWith('left', TRASH_PATH)
  })

  it('opens a context menu with an Empty Trash action on right-click', async () => {
    const user = userEvent.setup()
    render(<FolderTree />)

    await user.pointer({ keys: '[MouseRight]', target: screen.getByText('Recycle Bin') })

    expect(useContextMenuStore.getState().menu).not.toBeNull()
    expect(openContextMenuRowLabels()).toContain('Empty Trash')
  })
})
