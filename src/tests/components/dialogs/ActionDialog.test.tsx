import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, onTestFinished, vi } from 'vitest'
import { echoSavedSession, ipc } from '@/tests/ipc-mock'
import { ActionDialog } from '@/components/dialogs/ActionDialog'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import type { ListDirRequest, ListDirResponse } from '@/lib/types/ipc'
import { stubNavigatorPlatform } from '@/tests/utils/dom-stubs'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { resetAppStores, setPaneState } from '@/tests/utils/stores'

const FILE_SIZE_BYTES = 10
const EMPTY_FOLDER_ITEM_COUNT = 0

function folder(name: string) {
  return directoryEntry(windowsChildPath(TEST_ROOT, name), { itemCount: EMPTY_FOLDER_ITEM_COUNT })
}

function file(name: string) {
  return fileEntry(windowsChildPath(TEST_ROOT, name), { sizeBytes: FILE_SIZE_BYTES })
}

beforeEach(() => {
  resetAppStores()
  useActionDialogStore.getState().close()
  ipc.override(
    'list_dir',
    (payload: ListDirRequest): ListDirResponse => ({
      path: payload.path,
      entries: [folder('Reports')],
    }),
  )
  echoSavedSession()
  setPaneState('left', { path: TEST_ROOT })
})

describe('ActionDialog', () => {
  it('creates a folder and closes on success', async () => {
    const user = userEvent.setup()
    const create = vi.fn((payload: { parent: string; name: string }) => folder(payload.name))
    ipc.override('create_folder', create)

    useActionDialogStore.getState().open({ kind: 'newFolder', paneId: 'left' })
    render(<ActionDialog />)

    await user.type(screen.getByLabelText('Folder name'), 'Reports')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(useActionDialogStore.getState().dialog).toBeNull())
    expect(create).toHaveBeenCalledWith({ parent: TEST_ROOT, name: 'Reports' })
  })

  it('shows the backend error and keeps the dialog open', async () => {
    const user = userEvent.setup()
    ipc.override('create_folder', () => {
      throw new Error('an item named "Reports" already exists')
    })

    useActionDialogStore.getState().open({ kind: 'newFolder', paneId: 'left' })
    render(<ActionDialog />)

    await user.type(screen.getByLabelText('Folder name'), 'Reports')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/already exists/)).toBeInTheDocument()
    expect(useActionDialogStore.getState().dialog).not.toBeNull()
  })

  it('creates a file on Enter and dismisses prompts on Escape', async () => {
    const user = userEvent.setup()
    const create = vi.fn((payload: { parent: string; name: string }) => file(payload.name))
    ipc.override('create_file', create)

    useActionDialogStore.getState().open({ kind: 'newFile', paneId: 'left' })
    const { unmount } = render(<ActionDialog />)

    await user.type(screen.getByLabelText('File name'), 'notes.txt{Enter}')

    await waitFor(() => expect(useActionDialogStore.getState().dialog).toBeNull())
    expect(create).toHaveBeenCalledWith({ parent: TEST_ROOT, name: 'notes.txt' })

    unmount()
    useActionDialogStore.getState().open({ kind: 'newFile', paneId: 'left' })
    render(<ActionDialog />)
    await user.keyboard('{Escape}')
    expect(useActionDialogStore.getState().dialog).toBeNull()
  })

  it('confirms a permanent delete and enqueues it through the queue', async () => {
    const user = userEvent.setup()
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)

    useActionDialogStore.getState().open({
      kind: 'delete',
      paneId: 'left',
      targets: [
        { id: 'a', name: 'a.txt', path: windowsChildPath(TEST_ROOT, 'a.txt') },
        { id: 'b', name: 'b.txt', path: windowsChildPath(TEST_ROOT, 'b.txt') },
      ],
    })
    render(<ActionDialog />)

    expect(screen.getByText('Delete 2 items permanently?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(useActionDialogStore.getState().dialog).toBeNull())
    expect(startOp).toHaveBeenCalledWith({
      kind: 'delete',
      destinationDir: '',
      items: [
        { sourcePath: windowsChildPath(TEST_ROOT, 'a.txt'), name: 'a.txt', sizeBytes: 0 },
        { sourcePath: windowsChildPath(TEST_ROOT, 'b.txt'), name: 'b.txt', sizeBytes: 0 },
      ],
    })
  })

  it('names the Trash and lists sizes in the delete dialog on macOS', () => {
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    useActionDialogStore.getState().open({
      kind: 'delete',
      paneId: 'left',
      targets: [
        { id: 'a', name: 'a.zip', path: '/a.zip', sizeBytes: 2048 },
        { id: 'b', name: 'b.mp4', path: '/b.mp4', sizeBytes: 1024 },
      ],
    })
    render(<ActionDialog />)

    expect(
      screen.getByText(/These items skip the Trash\. You can't undo this\./),
    ).toBeInTheDocument()
    expect(screen.getByText('a.zip · 2.0 KB')).toBeInTheDocument()
    expect(screen.getByText('b.mp4 · 1.0 KB')).toBeInTheDocument()
  })

  it('renders singular delete copy, handles Escape, and shows delete errors', async () => {
    const user = userEvent.setup()
    ipc.override('start_op', () => {
      throw new Error('delete was denied')
    })

    useActionDialogStore.getState().open({
      kind: 'delete',
      paneId: 'left',
      targets: [{ id: 'a', name: 'a.txt', path: windowsChildPath(TEST_ROOT, 'a.txt') }],
    })
    const { unmount } = render(<ActionDialog />)

    expect(screen.getByText('Delete 1 item permanently?')).toBeInTheDocument()
    expect(screen.getByText('a.txt')).toBeInTheDocument()
    expect(screen.getByText(/This item skips the Recycle Bin/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('delete was denied')).toBeInTheDocument()
    expect(useActionDialogStore.getState().dialog).not.toBeNull()

    unmount()
    useActionDialogStore.getState().open({
      kind: 'delete',
      paneId: 'left',
      targets: [{ id: 'a', name: 'a.txt', path: windowsChildPath(TEST_ROOT, 'a.txt') }],
    })
    render(<ActionDialog />)
    await user.keyboard('{Escape}')
    expect(useActionDialogStore.getState().dialog).toBeNull()
  })

  it('confirms calculating all folder sizes and requests sizes for every folder in the pane', async () => {
    const user = userEvent.setup()
    const requestFolderSizes = vi.fn(() => undefined)
    ipc.override('request_folder_sizes', requestFolderSizes)
    setPaneState('left', { entries: [folder('Reports'), file('notes.txt')] })

    useActionDialogStore.getState().open({ kind: 'calculateAllSizes', paneId: 'left' })
    render(<ActionDialog />)

    expect(screen.getByText('Calculate all folder sizes?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Calculate' }))

    await waitFor(() => expect(useActionDialogStore.getState().dialog).toBeNull())
    expect(requestFolderSizes).toHaveBeenCalledWith({
      paths: [windowsChildPath(TEST_ROOT, 'Reports')],
    })
  })

  it('shows the backend error when calculating all folder sizes fails', async () => {
    const user = userEvent.setup()
    ipc.override('request_folder_sizes', () => {
      throw new Error('scan was denied')
    })
    setPaneState('left', { entries: [folder('Reports')] })

    useActionDialogStore.getState().open({ kind: 'calculateAllSizes', paneId: 'left' })
    render(<ActionDialog />)

    await user.click(screen.getByRole('button', { name: 'Calculate' }))
    expect(await screen.findByText('scan was denied')).toBeInTheDocument()
    expect(useActionDialogStore.getState().dialog).not.toBeNull()
  })

  it('confirms a permanent delete from the trash pane and reloads it', async () => {
    const user = userEvent.setup()
    const deleteFromTrash = vi.fn(() => undefined)
    ipc.override('delete_from_trash', deleteFromTrash)
    ipc.override('list_trash', () => ({ entries: [] }))

    useActionDialogStore.getState().open({
      kind: 'deleteFromTrash',
      paneId: 'left',
      targets: [{ id: 'orphan.txt', name: 'orphan.txt', path: 'orphan.txt' }],
    })
    render(<ActionDialog />)

    expect(screen.getByText('Delete 1 item from trash?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(useActionDialogStore.getState().dialog).toBeNull())
    expect(deleteFromTrash).toHaveBeenCalledWith({ ids: ['orphan.txt'] })
  })

  it('shows the backend error when deleting from trash fails', async () => {
    const user = userEvent.setup()
    ipc.override('delete_from_trash', () => {
      throw new Error('item is locked')
    })

    useActionDialogStore.getState().open({
      kind: 'deleteFromTrash',
      paneId: 'left',
      targets: [{ id: 'orphan.txt', name: 'orphan.txt', path: 'orphan.txt' }],
    })
    render(<ActionDialog />)

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('item is locked')).toBeInTheDocument()
    expect(useActionDialogStore.getState().dialog).not.toBeNull()
  })

  it('confirms a transfer and shows what will move from where to where', async () => {
    const user = userEvent.setup()
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)

    useActionDialogStore.getState().open({
      kind: 'transferConfirm',
      paneId: 'left',
      operation: 'move',
      sourceDir: TEST_ROOT,
      destinationDir: 'D:\\dest',
      targets: [
        { id: 'a', name: 'a.txt', path: windowsChildPath(TEST_ROOT, 'a.txt'), sizeBytes: 10 },
        { id: 'b', name: 'b.txt', path: windowsChildPath(TEST_ROOT, 'b.txt'), sizeBytes: 12 },
      ],
    })
    render(<ActionDialog />)

    expect(screen.getByText('Move 2 items to the other pane?')).toBeInTheDocument()
    expect(screen.getByText(TEST_ROOT)).toBeInTheDocument()
    expect(screen.getByText('D:\\dest')).toBeInTheDocument()
    expect(screen.getByText('a.txt · 10 B')).toBeInTheDocument()
    expect(screen.getByText('b.txt · 12 B')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Move' }))

    await waitFor(() => expect(useActionDialogStore.getState().dialog).toBeNull())
    expect(startOp).toHaveBeenCalledWith({
      kind: 'move',
      destinationDir: 'D:\\dest',
      items: [
        { sourcePath: windowsChildPath(TEST_ROOT, 'a.txt'), name: 'a.txt', sizeBytes: 10 },
        { sourcePath: windowsChildPath(TEST_ROOT, 'b.txt'), name: 'b.txt', sizeBytes: 12 },
      ],
    })
  })

  it('renders transfer overflow, submits on Enter, and keeps the dialog open on queue errors', async () => {
    const user = userEvent.setup()
    const startOp = vi.fn(() => {
      throw new Error('queue is unavailable')
    })
    ipc.override('start_op', startOp)

    useActionDialogStore.getState().open({
      kind: 'transferConfirm',
      paneId: 'left',
      operation: 'copy',
      sourceDir: TEST_ROOT,
      destinationDir: 'D:\\dest',
      targets: [
        { id: 'a', name: 'a.txt', path: windowsChildPath(TEST_ROOT, 'a.txt'), sizeBytes: null },
        { id: 'b', name: 'b.txt', path: windowsChildPath(TEST_ROOT, 'b.txt'), sizeBytes: 12 },
        { id: 'c', name: 'c.txt', path: windowsChildPath(TEST_ROOT, 'c.txt'), sizeBytes: 14 },
        { id: 'd', name: 'd.txt', path: windowsChildPath(TEST_ROOT, 'd.txt'), sizeBytes: 16 },
        { id: 'e', name: 'e.txt', path: windowsChildPath(TEST_ROOT, 'e.txt'), sizeBytes: 18 },
      ],
    })
    const { unmount } = render(<ActionDialog />)

    expect(screen.getByText('Copy 5 items to the other pane?')).toBeInTheDocument()
    // Three lines, then a count: a.txt has no size yet, so it shows its name only.
    expect(screen.getByText('a.txt')).toBeInTheDocument()
    expect(screen.getByText('c.txt · 14 B')).toBeInTheDocument()
    expect(screen.getByText('and 2 more')).toBeInTheDocument()

    await user.keyboard('{Enter}')

    expect(await screen.findByText('queue is unavailable')).toBeInTheDocument()
    expect(startOp).toHaveBeenCalledWith({
      kind: 'copy',
      destinationDir: 'D:\\dest',
      items: [
        { sourcePath: windowsChildPath(TEST_ROOT, 'a.txt'), name: 'a.txt', sizeBytes: 0 },
        { sourcePath: windowsChildPath(TEST_ROOT, 'b.txt'), name: 'b.txt', sizeBytes: 12 },
        { sourcePath: windowsChildPath(TEST_ROOT, 'c.txt'), name: 'c.txt', sizeBytes: 14 },
        { sourcePath: windowsChildPath(TEST_ROOT, 'd.txt'), name: 'd.txt', sizeBytes: 16 },
        { sourcePath: windowsChildPath(TEST_ROOT, 'e.txt'), name: 'e.txt', sizeBytes: 18 },
      ],
    })
    expect(useActionDialogStore.getState().dialog).not.toBeNull()

    unmount()
    useActionDialogStore.getState().open({
      kind: 'transferConfirm',
      paneId: 'left',
      operation: 'copy',
      sourceDir: TEST_ROOT,
      destinationDir: 'D:\\dest',
      targets: [{ id: 'a', name: 'a.txt', path: windowsChildPath(TEST_ROOT, 'a.txt') }],
    })
    render(<ActionDialog />)
    await user.keyboard('{Escape}')
    expect(useActionDialogStore.getState().dialog).toBeNull()
  })

  it('confirms archive jobs with an editable archive path or base folder', async () => {
    const user = userEvent.setup()
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)

    useActionDialogStore.getState().open({
      kind: 'archiveConfirm',
      paneId: 'left',
      operation: 'compress',
      destinationDir: TEST_ROOT,
      targets: [
        { id: 'a', name: 'a.txt', path: windowsChildPath(TEST_ROOT, 'a.txt'), sizeBytes: 10 },
        { id: 'b', name: 'b.txt', path: windowsChildPath(TEST_ROOT, 'b.txt'), sizeBytes: null },
      ],
    })
    const { unmount } = render(<ActionDialog />)

    expect(screen.getByText('Compress 2 items?')).toBeInTheDocument()
    expect(screen.queryByText('Items')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Archive path')).toHaveValue(
      windowsChildPath(TEST_ROOT, 'Archive.zip'),
    )
    await user.clear(screen.getByLabelText('Archive path'))
    await user.type(screen.getByLabelText('Archive path'), 'D:\\archives\\Bundle')
    await user.click(screen.getByRole('button', { name: 'Compress' }))

    await waitFor(() => expect(useActionDialogStore.getState().dialog).toBeNull())
    expect(startOp).toHaveBeenCalledWith({
      kind: 'compress',
      destinationDir: 'D:\\archives\\Bundle.zip',
      items: [
        { sourcePath: windowsChildPath(TEST_ROOT, 'a.txt'), name: 'a.txt', sizeBytes: 10 },
        { sourcePath: windowsChildPath(TEST_ROOT, 'b.txt'), name: 'b.txt', sizeBytes: 0 },
      ],
    })

    unmount()
    startOp.mockClear()
    useActionDialogStore.getState().open({
      kind: 'archiveConfirm',
      paneId: 'left',
      operation: 'extract',
      destinationDir: TEST_ROOT,
      targets: [
        {
          id: 'zip',
          name: 'Archive.zip',
          path: windowsChildPath(TEST_ROOT, 'Archive.zip'),
          sizeBytes: 900,
        },
      ],
    })
    render(<ActionDialog />)

    expect(screen.getByText('Extract 1 item?')).toBeInTheDocument()
    expect(screen.queryByText('Items')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Base folder')).toHaveValue(TEST_ROOT)
    await user.keyboard('{Enter}')

    await waitFor(() => expect(useActionDialogStore.getState().dialog).toBeNull())
    expect(startOp).toHaveBeenCalledWith({
      kind: 'extract',
      destinationDir: TEST_ROOT,
      items: [
        {
          sourcePath: windowsChildPath(TEST_ROOT, 'Archive.zip'),
          name: 'Archive.zip',
          sizeBytes: 0,
        },
      ],
    })
  })

  it('keeps archive confirmation open on queue errors and closes on Escape', async () => {
    const user = userEvent.setup()
    ipc.override('start_op', () => {
      throw new Error('archive queue failed')
    })

    useActionDialogStore.getState().open({
      kind: 'archiveConfirm',
      paneId: 'left',
      operation: 'extract',
      destinationDir: TEST_ROOT,
      targets: [
        { id: 'zip', name: 'Archive.zip', path: windowsChildPath(TEST_ROOT, 'Archive.zip') },
      ],
    })
    const { unmount } = render(<ActionDialog />)

    await user.click(screen.getByRole('button', { name: 'Extract' }))
    expect(await screen.findByText('archive queue failed')).toBeInTheDocument()
    expect(useActionDialogStore.getState().dialog).not.toBeNull()

    unmount()
    useActionDialogStore.getState().open({
      kind: 'archiveConfirm',
      paneId: 'left',
      operation: 'compress',
      destinationDir: TEST_ROOT,
      targets: [{ id: 'a', name: 'a.txt', path: windowsChildPath(TEST_ROOT, 'a.txt') }],
    })
    render(<ActionDialog />)
    await user.keyboard('{Escape}')
    expect(useActionDialogStore.getState().dialog).toBeNull()
  })

  it('replaces a permission failure with the administrator restart prompt', async () => {
    const user = userEvent.setup()
    ipc.override('create_folder', () => {
      throw new Error('Failed to create folder: Access is denied. (os error 5)')
    })
    const restart = vi.fn(() => undefined)
    ipc.override('restart_as_admin', restart)

    useActionDialogStore.getState().open({ kind: 'newFolder', paneId: 'left' })
    render(<ActionDialog />)

    await user.type(screen.getByLabelText('Folder name'), 'Reports')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(
      await screen.findByRole('dialog', { name: 'Administrator permissions needed' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Access is denied\. \(os error 5\)/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Restart as administrator' }))
    await waitFor(() => expect(restart).toHaveBeenCalled())
  })

  it('keeps the prompt open when the elevated restart fails', async () => {
    const user = userEvent.setup()
    ipc.override('restart_as_admin', () => {
      throw new Error('the administrator permission request was refused')
    })

    useActionDialogStore.getState().open({
      kind: 'adminRequired',
      message: 'Access is denied. (os error 5)',
    })
    render(<ActionDialog />)

    await user.click(screen.getByRole('button', { name: 'Restart as administrator' }))

    expect(
      await screen.findByText(/the administrator permission request was refused/),
    ).toBeInTheDocument()
    expect(useActionDialogStore.getState().dialog).not.toBeNull()

    await user.keyboard('{Escape}')
    expect(useActionDialogStore.getState().dialog).toBeNull()
  })

  it('dismisses on cancel without calling the backend', async () => {
    const user = userEvent.setup()
    const create = vi.fn(() => folder('x'))
    ipc.override('create_file', create)

    useActionDialogStore.getState().open({ kind: 'newFile', paneId: 'left' })
    render(<ActionDialog />)

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(useActionDialogStore.getState().dialog).toBeNull()
    expect(create).not.toHaveBeenCalled()
  })
})
