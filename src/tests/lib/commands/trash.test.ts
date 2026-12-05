import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { canExecuteCommand, executeCommand } from '@/lib/commands'
import { TRASH_PATH } from '@/lib/trash'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { useErrorToastStore } from '@/stores/error-toast-store'
import { usePanesStore } from '@/stores/panes-store'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import { TEST_ROOT } from '@/tests/utils/fixture-constants'
import { setPaneState } from '@/tests/utils/stores'
import { orphanTrashEntry, resetCommandTestStores, trashEntry } from './commands-helpers'

const NO_ORIGINAL_LOCATION_MESSAGE =
  "'report.txt' has no known original location and cannot be restored"

describe('trash pane commands', () => {
  beforeEach(() => {
    resetCommandTestStores()
    setPaneState('left', {
      path: TRASH_PATH,
      entries: [trashEntry('report.txt'), orphanTrashEntry('orphan.txt')],
    })
  })

  it('is a no-op outside the trash pane and gates restore/emptyTrash there', () => {
    setPaneState('left', { path: TEST_ROOT })
    expect(canExecuteCommand('restore', 'left', 'report.txt')).toBe(false)
    expect(canExecuteCommand('emptyTrash', 'left')).toBe(false)
  })

  it('keeps Search everywhere available from the trash pane', () => {
    expect(canExecuteCommand('searchEverywhere', 'left')).toBe(true)
    executeCommand('searchEverywhere', 'left')
    expect(useSearchPaletteStore.getState().isOpen).toBe(true)
    act(() => useSearchPaletteStore.getState().reset())
  })

  it('requires a known original location to allow restore', () => {
    expect(canExecuteCommand('restore', 'left', 'report.txt')).toBe(true)
    expect(canExecuteCommand('restore', 'left', 'orphan.txt')).toBe(false)
    expect(canExecuteCommand('emptyTrash', 'left')).toBe(true)
  })

  it('restores the target entry and reloads the pane', async () => {
    const restoreFromTrash = vi.fn(() => undefined)
    ipc.override('restore_from_trash', restoreFromTrash)
    ipc.override('list_trash', () => ({ entries: [] }))

    executeCommand('restore', 'left', 'report.txt')

    await waitFor(() => expect(restoreFromTrash).toHaveBeenCalledWith({ ids: ['report.txt'] }))
    await waitFor(() => expect(usePanesStore.getState().panes.left.entries).toEqual([]))
  })

  it('shows an error toast when restore fails', async () => {
    ipc.reject('restore_from_trash', new Error(NO_ORIGINAL_LOCATION_MESSAGE))

    executeCommand('restore', 'left', 'report.txt')

    await waitFor(() =>
      expect(useErrorToastStore.getState().message).toBe(NO_ORIGINAL_LOCATION_MESSAGE),
    )
  })

  it('opens a delete-from-trash confirmation for plain delete and delete-permanent alike', () => {
    executeCommand('delete', 'left', 'report.txt')
    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'deleteFromTrash',
      targets: [{ id: 'report.txt', name: 'report.txt' }],
    })

    useActionDialogStore.getState().close()
    executeCommand('deletePermanent', 'left', 'orphan.txt')
    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'deleteFromTrash',
      targets: [{ id: 'orphan.txt', name: 'orphan.txt' }],
    })
  })

  it('does not require an original location to permanently delete a trash entry', () => {
    expect(canExecuteCommand('delete', 'left', 'orphan.txt')).toBe(true)
    expect(canExecuteCommand('deletePermanent', 'left', 'orphan.txt')).toBe(true)
  })

  it('confirms emptying a trash that has entries and ignores an empty one', () => {
    executeCommand('emptyTrash', 'left')
    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'emptyTrash',
      paneId: 'left',
      count: 2,
    })

    useActionDialogStore.getState().close()
    setPaneState('left', { entries: [] })
    executeCommand('emptyTrash', 'left')
    expect(useActionDialogStore.getState().dialog).toBeNull()
  })
})
