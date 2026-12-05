import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { executeCommand } from '@/lib/commands'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { useErrorToastStore } from '@/stores/error-toast-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { usePanesStore } from '@/stores/panes-store'
import { useSearchPaletteStore } from '@/stores/search-palette-store'
import { useSelectionStore } from '@/stores/selection-store'
import { useSettingsStore } from '@/stores/settings-store'
import { fileEntry } from '@/tests/utils/entry-fixtures'
import { volumeInfo } from '@/tests/utils/volume-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { selectEntries, setPaneState, stubStoreAction } from '@/tests/utils/stores'
import { ENTRY_SIZE_BYTES, resetCommandTestStores } from './commands-helpers'

describe('executeCommand file actions', () => {
  beforeEach(() => {
    resetCommandTestStores()
  })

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
})
