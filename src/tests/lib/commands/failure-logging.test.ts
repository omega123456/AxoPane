import { waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { captureFrontendLog, ipc } from '@/tests/ipc-mock'
import { executeCommand } from '@/lib/commands'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { useClipboardStore } from '@/stores/clipboard-store'
import { useErrorToastStore } from '@/stores/error-toast-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { folder, resetCommandTestStores } from './commands-helpers'

describe('command failure logging', () => {
  beforeEach(() => {
    resetCommandTestStores()
  })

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
