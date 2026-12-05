import { waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { canExecuteCommand, executeCommand, selectedEntriesForPane } from '@/lib/commands'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { clipboardEntries, useClipboardStore } from '@/stores/clipboard-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { selectEntries, setPaneState } from '@/tests/utils/stores'
import { ENTRY_SIZE_BYTES, file, resetCommandTestStores } from './commands-helpers'

describe('executeCommand clipboard, transfers and gating', () => {
  beforeEach(() => {
    resetCommandTestStores()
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
