import { beforeEach, vi, onTestFinished } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { runCompressCommand, runExtractCommand } from '@/lib/archive-commands'
import { ipc, captureFrontendLog } from '@/tests/ipc-mock'
import { canExecuteCommand, executeCommand, selectedEntriesForPane } from '@/lib/commands'
import { showPropertiesDialog, toPropertiesDialogItem } from '@/lib/properties-commands'
import { TRASH_PATH } from '@/lib/trash'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { clipboardEntries, useClipboardStore } from '@/stores/clipboard-store'
import { useErrorToastStore } from '@/stores/error-toast-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { usePanesStore } from '@/stores/panes-store'
import { usePropertiesDialogStore } from '@/stores/properties-dialog-store'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import { useSelectionStore } from '@/stores/selection-store'
import { useSettingsStore } from '@/stores/settings-store'
import { fileEntry, testRootFile, testRootFolder } from '@/tests/utils/entry-fixtures'
import { volumeInfo } from '@/tests/utils/volume-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { stubStoreAction, resetAppStores, setPaneState, selectEntries } from '@/tests/utils/stores'

const ENTRY_SIZE_BYTES = 10
const ENTRY_ITEM_COUNT = 1
const NO_ORIGINAL_LOCATION_MESSAGE =
  "'report.txt' has no known original location and cannot be restored"

function folder(name: string) {
  return testRootFolder(name, { itemCount: ENTRY_ITEM_COUNT })
}

function file(name: string) {
  return testRootFile(name, { sizeBytes: ENTRY_SIZE_BYTES })
}

function trashEntry(name: string) {
  return testRootFile(name, {
    sizeBytes: ENTRY_SIZE_BYTES,
    trashId: name,
    originalPath: windowsChildPath(TEST_ROOT, name),
  })
}

function orphanTrashEntry(name: string) {
  return testRootFile(name, { sizeBytes: ENTRY_SIZE_BYTES, trashId: name })
}

beforeEach(() => {
  resetAppStores()
  act(() => {
    useErrorToastStore.getState().dismiss()
  })
  useActionDialogStore.getState().close()
  useClipboardStore.getState().clearClipboard()
  useInlineRenameStore.getState().reset()
  usePropertiesDialogStore.getState().close()
  useSettingsStore.getState().close()
  setPaneState('left', { path: TEST_ROOT, entries: [folder('Alpha'), file('Beta')] })
  setPaneState('right', { path: 'D:\\dest' })
})

describe('executeCommand file actions', () => {
  it('opens the new-folder prompt', () => {
    executeCommand('newFolder', 'left')
    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'newFolder',
      paneId: 'left',
    })
  })

  it('opens the new-file prompt', () => {
    executeCommand('newFile', 'left')
    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'newFile',
      paneId: 'left',
    })
  })

  it('opens non-folder items through the OS opener command', async () => {
    const openPath = vi.fn(() => undefined)
    ipc.override('open_path', openPath)

    executeCommand('open', 'left', 'Beta')

    expect(openPath).toHaveBeenCalledWith({ path: windowsChildPath(TEST_ROOT, 'Beta') })
  })

  it('navigates folders and parent rows through the pane store', () => {
    const navigatePane = vi.fn()
    const goUp = vi.fn()
    onTestFinished(stubStoreAction(usePanesStore, 'navigatePane', navigatePane))
    onTestFinished(stubStoreAction(usePanesStore, 'goUp', goUp))

    executeCommand('open', 'left', 'Alpha')
    executeCommand('open', 'left', '..')

    expect(navigatePane).toHaveBeenCalledWith('left', windowsChildPath(TEST_ROOT, 'Alpha'))
    expect(goUp).toHaveBeenCalledWith('left')
  })

  it('runs pane-level commands for go-up, refresh, clear-filter, select-all, and settings', () => {
    const goUp = vi.fn()
    const refreshSizes = vi.fn()
    const clearFilter = vi.fn()
    onTestFinished(stubStoreAction(usePanesStore, 'goUp', goUp))
    onTestFinished(stubStoreAction(usePanesStore, 'refreshSizes', refreshSizes))
    onTestFinished(stubStoreAction(usePanesStore, 'clearFilter', clearFilter))

    // showSettings reopens the section the user last viewed this session.
    useSettingsStore.setState({ section: 'columns' })

    executeCommand('goUp', 'left')
    executeCommand('refresh', 'left')
    executeCommand('clearFilter', 'left')
    executeCommand('selectAll', 'left')
    executeCommand('showSettings', 'left')

    expect(goUp).toHaveBeenCalledWith('left')
    expect(refreshSizes).toHaveBeenCalledWith('left')
    expect(clearFilter).toHaveBeenCalledWith('left')
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Alpha', 'Beta'])
    expect(useSettingsStore.getState().isOpen).toBe(true)

    executeCommand('searchEverywhere', 'left')
    expect(useSearchPaletteStore.getState().isOpen).toBe(true)
    act(() => useSearchPaletteStore.getState().reset())
    expect(useSettingsStore.getState().section).toBe('columns')
  })

  it('requests manual size only for the focused directory target', () => {
    const requestManualSize = vi.fn()
    onTestFinished(stubStoreAction(usePanesStore, 'requestManualSize', requestManualSize))

    executeCommand('calculateSize', 'left', 'Alpha')
    executeCommand('calculateSize', 'left')

    expect(requestManualSize.mock.calls).toEqual([['left', 'Alpha']])
  })

  it('opens directories in a new tab in the current or opposite pane', () => {
    const openTabFromPath = vi.fn()
    onTestFinished(stubStoreAction(usePanesStore, 'openTabFromPath', openTabFromPath))

    executeCommand('openInNewTab', 'left', 'Alpha')
    executeCommand('openInNewTab', 'left', 'Beta')
    executeCommand('openInOtherPane', 'left', 'Alpha')
    executeCommand('openInOtherPane', 'left', 'Beta')

    expect(openTabFromPath.mock.calls).toEqual([
      ['left', windowsChildPath(TEST_ROOT, 'Alpha')],
      ['right', windowsChildPath(TEST_ROOT, 'Alpha')],
    ])
  })

  it('starts an inline rename seeded with the target name', () => {
    executeCommand('rename', 'left', 'Alpha')
    expect(useInlineRenameStore.getState().rename).toMatchObject({
      paneId: 'left',
      entryId: 'Alpha',
      initialValue: 'Alpha',
      path: windowsChildPath(TEST_ROOT, 'Alpha'),
    })
  })

  it('renames the sole selected entry when invoked without an explicit target', () => {
    selectEntries('left', ['Beta'])
    executeCommand('rename', 'left')
    expect(useInlineRenameStore.getState().rename).toMatchObject({ entryId: 'Beta' })
  })

  it('does not start inline rename when multiple entries are selected', () => {
    selectEntries('left', ['Alpha', 'Beta'])
    executeCommand('rename', 'left')
    expect(useInlineRenameStore.getState().rename).toBeNull()
  })

  it('moves selected entries to trash without opening a dialog', async () => {
    const moveToTrash = vi.fn(() => undefined)
    ipc.override('move_to_trash', moveToTrash)
    selectEntries('left', ['Alpha', 'Beta'])

    executeCommand('delete', 'left')

    await waitFor(() =>
      expect(moveToTrash.mock.calls).toEqual([
        [{ paths: [windowsChildPath(TEST_ROOT, 'Alpha'), windowsChildPath(TEST_ROOT, 'Beta')] }],
      ]),
    )
    expect(useActionDialogStore.getState().dialog).toBeNull()
  })

  it('confirms permanent deletion instead of using trash for a network volume', () => {
    const moveToTrash = vi.fn(() => undefined)
    ipc.override('move_to_trash', moveToTrash)
    const teamShare = 'Z:\\Team'
    usePanesStore.setState({
      volumes: [
        volumeInfo({
          mountRoot: 'Z:\\',
          label: 'Team share',
          totalBytes: 0,
          freeBytes: 0,
          isNetwork: true,
        }),
      ],
    })
    setPaneState('left', {
      path: teamShare,
      entries: [
        fileEntry(windowsChildPath(teamShare, 'Quarterly report.pdf'), {
          id: 'Quarterly report.pdf',
          sizeBytes: ENTRY_SIZE_BYTES,
        }),
      ],
    })

    executeCommand('delete', 'left', 'Quarterly report.pdf')

    expect(moveToTrash).not.toHaveBeenCalled()
    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'delete',
      paneId: 'left',
      targets: [{ name: 'Quarterly report.pdf', path: 'Z:\\Team\\Quarterly report.pdf' }],
    })
  })

  it('shows a toast when moving an item to trash fails', async () => {
    ipc.override('move_to_trash', () => {
      throw new Error('The recycle bin is unavailable')
    })

    executeCommand('delete', 'left', 'Beta')

    await waitFor(() =>
      expect(useErrorToastStore.getState().message).toBe('The recycle bin is unavailable'),
    )
  })

  it('opens a permanent delete confirmation for the selected entries', () => {
    selectEntries('left', ['Alpha', 'Beta'])
    executeCommand('deletePermanent', 'left')
    const dialog = useActionDialogStore.getState().dialog
    expect(dialog?.kind).toBe('delete')
    expect(dialog).toMatchObject({
      targets: [
        { id: 'Alpha', path: windowsChildPath(TEST_ROOT, 'Alpha') },
        { id: 'Beta', path: windowsChildPath(TEST_ROOT, 'Beta') },
      ],
    })
  })

  it('copies and cuts selected entries into the clipboard', () => {
    const writeFileClipboard = vi.fn(() => undefined)
    ipc.override('write_file_clipboard', writeFileClipboard)
    selectEntries('left', ['Beta'])

    executeCommand('copy', 'left')
    expect(useClipboardStore.getState().snapshot).toMatchObject({
      mode: 'copy',
      sourcePaneId: 'left',
      entries: [{ id: 'Beta' }],
    })
    const copyPayload = {
      mode: 'copy',
      paths: [windowsChildPath(TEST_ROOT, 'Beta')],
    }
    expect(writeFileClipboard.mock.calls).toEqual([[copyPayload]])

    executeCommand('cut', 'left', 'Alpha')
    expect(useClipboardStore.getState().snapshot).toMatchObject({
      mode: 'move',
      sourcePaneId: 'left',
      entries: [{ id: 'Alpha' }],
    })
    expect(writeFileClipboard.mock.calls).toEqual([
      [copyPayload],
      [
        {
          mode: 'move',
          paths: [windowsChildPath(TEST_ROOT, 'Alpha')],
        },
      ],
    ])
  })

  it('pastes clipboard entries through the queue and clears moved items after enqueue', async () => {
    const startOp = vi.fn(() => 'op-1')
    const clearFileClipboard = vi.fn(() => undefined)
    ipc.override('start_op', startOp)
    ipc.override('clear_file_clipboard', clearFileClipboard)
    useClipboardStore
      .getState()
      .setClipboard({ mode: 'move', sourcePaneId: 'right', entries: [file('Beta')] })

    executeCommand('paste', 'left')
    await waitFor(() =>
      expect(startOp.mock.calls).toEqual([
        [
          {
            kind: 'move',
            destinationDir: TEST_ROOT,
            items: [
              {
                sourcePath: windowsChildPath(TEST_ROOT, 'Beta'),
                name: 'Beta',
                sizeBytes: ENTRY_SIZE_BYTES,
              },
            ],
          },
        ],
      ]),
    )
    expect(clipboardEntries(useClipboardStore.getState().snapshot)).toEqual([])
    expect(clearFileClipboard.mock.calls).toEqual([[undefined]])
  })

  it('does not paste with an empty clipboard', () => {
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)

    executeCommand('paste', 'left')

    expect(startOp).not.toHaveBeenCalled()
  })

  it('opens a transfer confirmation for copy-to-other-pane with source and destination folders', () => {
    setPaneState('right', { path: 'D:\\dest' })
    selectEntries('left', ['Alpha', 'Beta'])

    executeCommand('copyToOtherPane', 'left')

    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'transferConfirm',
      operation: 'copy',
      sourceDir: TEST_ROOT,
      destinationDir: 'D:\\dest',
      targets: [
        { id: 'Alpha', path: windowsChildPath(TEST_ROOT, 'Alpha') },
        { id: 'Beta', path: windowsChildPath(TEST_ROOT, 'Beta') },
      ],
    })
  })

  it('uses the focused item as the transfer target when there is no explicit target or selection', () => {
    setPaneState('left', { focusedEntryId: 'Alpha' })

    executeCommand('moveToOtherPane', 'left')

    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'transferConfirm',
      operation: 'move',
      targets: [{ id: 'Alpha', path: windowsChildPath(TEST_ROOT, 'Alpha') }],
    })
  })

  it('gates rename/delete on a target or selection', () => {
    expect(canExecuteCommand('rename', 'left', 'Alpha')).toBe(true)
    expect(canExecuteCommand('delete', 'left')).toBe(false)
    expect(canExecuteCommand('deletePermanent', 'left')).toBe(false)
    selectEntries('left', ['Alpha'])
    expect(canExecuteCommand('delete', 'left')).toBe(true)
    expect(canExecuteCommand('deletePermanent', 'left')).toBe(true)
  })

  it('gates commands that require clipboard entries, directory targets, or transfer candidates', () => {
    expect(canExecuteCommand('paste', 'left')).toBe(false)
    useClipboardStore
      .getState()
      .setClipboard({ mode: 'copy', sourcePaneId: 'left', entries: [file('Beta')] })
    expect(canExecuteCommand('paste', 'left')).toBe(true)

    expect(canExecuteCommand('selectAll', 'left')).toBe(true)
    expect(canExecuteCommand('openInNewTab', 'left', 'Alpha')).toBe(true)
    expect(canExecuteCommand('openInOtherPane', 'left', 'Beta')).toBe(false)
    expect(canExecuteCommand('calculateSize', 'left', 'Alpha')).toBe(true)
    expect(canExecuteCommand('copyToOtherPane', 'left')).toBe(false)

    setPaneState('left', { focusedEntryId: 'Beta' })
    expect(canExecuteCommand('moveToOtherPane', 'left')).toBe(true)
    expect(canExecuteCommand('showSettings', 'left')).toBe(true)
  })

  it('returns the concrete selected entries for the pane', () => {
    selectEntries('left', ['Beta'])

    expect(selectedEntriesForPane('left')).toEqual([
      expect.objectContaining({
        id: 'Beta',
        path: windowsChildPath(TEST_ROOT, 'Beta'),
      }),
    ])
  })
})

describe('archive and properties helpers', () => {
  it('acknowledges queued archive operations without claiming final completion', async () => {
    ipc.override('start_op', () => 'op-archive-1')

    await expect(
      runCompressCommand({
        paths: [windowsChildPath(TEST_ROOT, 'Alpha')],
        destinationDir: TEST_ROOT,
      }),
    ).resolves.toBe('op-archive-1')

    await expect(
      runExtractCommand({
        paths: [windowsChildPath(TEST_ROOT, 'Alpha.zip')],
        destinationDir: TEST_ROOT,
      }),
    ).resolves.toBe('op-archive-1')
  })

  it('opens the fallback properties dialog when native properties are unsupported', async () => {
    ipc.override('show_properties', () => ({ handled: false, message: 'unsupported' }))

    await showPropertiesDialog([toPropertiesDialogItem(file('Beta'))])

    expect(usePropertiesDialogStore.getState().dialog).toMatchObject({
      items: [expect.objectContaining({ path: windowsChildPath(TEST_ROOT, 'Beta') })],
    })
  })

  it('attempts native properties for multi-selection and falls back when unsupported', async () => {
    const nativeProperties = vi.fn(() => ({ handled: true, message: 'properties-opened' }))
    ipc.override('show_properties', nativeProperties)

    await showPropertiesDialog([
      toPropertiesDialogItem(folder('Alpha')),
      toPropertiesDialogItem(file('Beta')),
    ])

    expect(nativeProperties).toHaveBeenCalledWith({
      paths: [windowsChildPath(TEST_ROOT, 'Alpha'), windowsChildPath(TEST_ROOT, 'Beta')],
    })
    expect(usePropertiesDialogStore.getState().dialog).toBeNull()
  })
})

describe('trash pane commands', () => {
  beforeEach(() => {
    act(() => {
      useErrorToastStore.getState().dismiss()
    })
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

describe('command failure logging', () => {
  it('logs a command id the dispatch table does not know instead of throwing', () => {
    const frontendLog = captureFrontendLog()

    executeCommand('notACommand' as never, 'left')

    expect(frontendLog).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'command not implemented' }),
    )
  })

  it('logs and toasts a failed launch of the focused file without the admin prompt', async () => {
    const frontendLog = captureFrontendLog()
    const failure = `Failed to open "${windowsChildPath(TEST_ROOT, 'Beta')}": Access is denied. (os error 5)`
    ipc.reject('open_path', failure)

    executeCommand('open', 'left', 'Beta')

    await waitFor(() => expect(useErrorToastStore.getState().message).toBe(failure))
    expect(useActionDialogStore.getState().dialog).toBeNull()
    expect(frontendLog).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'open command failed' }),
    )
  })

  it('keeps the in-app clipboard when the OS clipboard write fails', async () => {
    const frontendLog = captureFrontendLog()
    ipc.reject('write_file_clipboard', new Error('busy'))

    executeCommand('copy', 'left', 'Alpha')

    expect(useClipboardStore.getState().snapshot?.mode).toBe('copy')
    await waitFor(() =>
      expect(frontendLog).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'write file clipboard failed' }),
      ),
    )
  })

  it('logs when clearing the OS clipboard after a move paste fails', async () => {
    const frontendLog = captureFrontendLog()
    ipc.override('start_op', () => 'op-move-1')
    ipc.reject('clear_file_clipboard', new Error('busy'))
    useClipboardStore
      .getState()
      .setClipboard({ mode: 'move', sourcePaneId: 'left', entries: [folder('Alpha')] })

    executeCommand('paste', 'right')

    await waitFor(() =>
      expect(frontendLog).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'clear file clipboard failed' }),
      ),
    )
    expect(useClipboardStore.getState().snapshot).toBeNull()
  })

  it('does nothing for rename without a single target', () => {
    executeCommand('rename', 'left')
    expect(useInlineRenameStore.getState().rename).toBeNull()
  })
})
