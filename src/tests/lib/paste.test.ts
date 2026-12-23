import { waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { captureFrontendLog, ipc } from '@/tests/ipc-mock'
import { executeCommand } from '@/lib/commands'
import type { DirectoryEntry } from '@/lib/types/ipc'
import { useClipboardStore } from '@/stores/clipboard-store'
import { useErrorToastStore } from '@/stores/error-toast-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { usePanesStore } from '@/stores/panes-store'
import { useSelectionStore } from '@/stores/selection-store'
import { TEST_ROOT } from '@/tests/utils/fixture-constants'
import { selectEntries, setPaneState } from '@/tests/utils/stores'
import { file, resetCommandTestStores } from './commands/commands-helpers'

const PASTED_TEXT = file('Pasted text.txt')
const OTHER_FOLDER = 'D:\\elsewhere'

function paneEntryNames() {
  return usePanesStore.getState().panes.left.entries.map((entry) => entry.name)
}

describe('pasting clipboard text or a picture', () => {
  beforeEach(() => {
    resetCommandTestStores()
  })

  it('creates the file, selects it and starts renaming it', async () => {
    const pasteContent = vi.fn(() => PASTED_TEXT)
    ipc.override('paste_clipboard_content', pasteContent)

    executeCommand('paste', 'left')

    await waitFor(() =>
      expect(useInlineRenameStore.getState().rename).toMatchObject({
        paneId: 'left',
        entryId: PASTED_TEXT.id,
        path: PASTED_TEXT.path,
        initialValue: 'Pasted text.txt',
      }),
    )
    expect(pasteContent.mock.calls).toEqual([[{ destinationDir: TEST_ROOT }]])
    expect(paneEntryNames()).toContain('Pasted text.txt')
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([PASTED_TEXT.id])
  })

  it('pastes newer clipboard content instead of files copied earlier in the app', async () => {
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)
    ipc.override('paste_clipboard_content', PASTED_TEXT)
    selectEntries('left', ['Beta'])
    executeCommand('copy', 'left')
    await waitFor(() => expect(useClipboardStore.getState().snapshot?.onOsClipboard).toBe(true))

    executeCommand('paste', 'left')

    await waitFor(() => expect(useInlineRenameStore.getState().rename).not.toBeNull())
    expect(startOp).not.toHaveBeenCalled()
  })

  it('says so when the clipboard holds nothing to paste', async () => {
    executeCommand('paste', 'left')

    await waitFor(() =>
      expect(useErrorToastStore.getState().message).toBe(
        'The clipboard has no files, text or picture to paste.',
      ),
    )
    expect(useInlineRenameStore.getState().rename).toBeNull()
  })

  it('logs and shows a failed paste', async () => {
    const frontendLog = captureFrontendLog()
    ipc.reject('paste_clipboard_content', new Error('The disk is full'))

    executeCommand('paste', 'left')

    await waitFor(() => expect(useErrorToastStore.getState().message).toBe('The disk is full'))
    expect(frontendLog).toHaveBeenCalledWith(expect.objectContaining({ message: 'paste failed' }))
  })

  it('leaves the pane alone when it moved to another folder during the paste', async () => {
    let finishPaste: (entry: DirectoryEntry) => void = () => undefined
    const pendingPaste = new Promise<DirectoryEntry>((resolve) => {
      finishPaste = resolve
    })
    const pasteContent = vi.fn(() => pendingPaste)
    ipc.override('paste_clipboard_content', pasteContent)

    executeCommand('paste', 'left')
    await waitFor(() => expect(pasteContent).toHaveBeenCalled())
    setPaneState('left', { path: OTHER_FOLDER, entries: [] })
    finishPaste(PASTED_TEXT)
    await pendingPaste
    await Promise.resolve()

    expect(paneEntryNames()).toEqual([])
    expect(useInlineRenameStore.getState().rename).toBeNull()
  })

  it('does not rename a pasted file that the pane is not showing', async () => {
    const pasteContent = vi.fn(() => PASTED_TEXT)
    ipc.override('paste_clipboard_content', pasteContent)
    setPaneState('left', { typing: true })

    executeCommand('paste', 'left')

    await waitFor(() => expect(pasteContent).toHaveBeenCalled())
    expect(useInlineRenameStore.getState().rename).toBeNull()
  })
})
