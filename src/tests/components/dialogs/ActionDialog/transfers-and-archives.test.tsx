import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, vi } from 'vitest'
import { echoSavedSession, ipc } from '@/tests/ipc-mock'
import { ActionDialog } from '@/components/dialogs/ActionDialog'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import type { ListDirRequest, ListDirResponse } from '@/lib/types/ipc'
import { directoryEntry } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { resetAppStores, setPaneState } from '@/tests/utils/stores'

const EMPTY_FOLDER_ITEM_COUNT = 0

function folder(name: string) {
  return directoryEntry(windowsChildPath(TEST_ROOT, name), { itemCount: EMPTY_FOLDER_ITEM_COUNT })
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

describe('ActionDialog transfers and archives', () => {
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

  it('confirms compress jobs with an editable archive path', async () => {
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
    render(<ActionDialog />)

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
  })

  it('confirms extract jobs with a base folder on Enter', async () => {
    const user = userEvent.setup()
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)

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
})
