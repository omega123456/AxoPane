import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { echoSavedSession, ipc } from '@/tests/ipc-mock'
import { ActionDialog } from '@/components/dialogs/ActionDialog'
import { ContextMenu } from '@/components/menus/ContextMenu'
import { FilePane } from '@/components/pane/FilePane'
import { executeCommand } from '@/lib/commands'
import { resolveCommandForEvent } from '@/lib/keymap'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { useClipboardStore } from '@/stores/clipboard-store'
import { useKeymapStore } from '@/stores/keymap-store'
import { usePanesStore } from '@/stores/panes-store'
import { useSelectionStore } from '@/stores/selection-store'
import type { LoadNativeMenuRequest } from '@/lib/types/ipc'
import { stubNavigatorPlatform } from '@/tests/utils/dom-stubs'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { selectEntries, setPaneState, stubStoreAction } from '@/tests/utils/stores'
import {
  DIR_PATH,
  ENTRY_SIZE_BYTES,
  file,
  folder,
  resetFilePaneTestStores,
  restoreRealTimers,
  seedPane,
} from './file-pane-helpers'

describe('FilePane commands and shortcuts', () => {
  beforeEach(() => {
    resetFilePaneTestStores()
  })

  afterEach(() => {
    restoreRealTimers()
  })

  it('renames inline instead of opening a modal', async () => {
    const rename = vi.fn((payload: { path: string; newName: string }) => ({
      ...file(payload.newName),
      path: `${TEST_ROOT}\\${payload.newName}`,
    }))
    ipc.override('rename_entry', rename)
    ipc.override('list_dir', (payload) => ({
      path: payload.path,
      entries: [file('Reports')],
    }))
    echoSavedSession()
    seedPane({ path: TEST_ROOT, entries: [file('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)
    act(() => {
      executeCommand('rename', 'left', 'Alpha')
    })

    const input = await screen.findByRole('textbox', { name: 'Rename Alpha' })
    expect(screen.queryByRole('dialog', { name: 'Rename' })).not.toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'Reports' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => {
      expect(rename).toHaveBeenCalledWith({
        path: windowsChildPath(TEST_ROOT, 'Alpha'),
        newName: 'Reports',
      })
    })
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Rename Alpha' })).not.toBeInTheDocument()
    })
  })

  it('requires confirmation before cross-pane transfers from F5 and F6 start', async () => {
    const user = userEvent.setup()
    const startSpy = vi.fn(() => 'op-1')
    ipc.override('start_op', startSpy)
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha')], focusedEntryId: 'Alpha' })
    setPaneState('right', { path: 'D:\\dest' })

    render(
      <>
        <FilePane paneId="left" />
        <ActionDialog />
      </>,
    )
    screen.getByLabelText('Left pane').focus()

    await user.keyboard('{F5}')
    const copyDialog = screen.getByRole('dialog', { name: 'Confirm copy' })
    expect(copyDialog).toBeInTheDocument()
    expect(within(copyDialog).getByText(TEST_ROOT)).toBeInTheDocument()
    expect(within(copyDialog).getByText('D:\\dest')).toBeInTheDocument()
    expect(within(copyDialog).getByText('Alpha · 10 B')).toBeInTheDocument()
    expect(startSpy).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Copy' }))

    const copyRequest = {
      kind: 'copy',
      destinationDir: 'D:\\dest',
      items: [{ sourcePath: windowsChildPath(TEST_ROOT, 'Alpha'), name: 'Alpha', sizeBytes: 10 }],
    }
    expect(startSpy.mock.calls).toEqual([[copyRequest]])

    screen.getByLabelText('Left pane').focus()
    await user.keyboard('{F6}')
    expect(screen.getByRole('dialog', { name: 'Confirm move' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Move' }))

    expect(startSpy.mock.calls).toEqual([
      [copyRequest],
      [
        {
          kind: 'move',
          destinationDir: 'D:\\dest',
          items: [
            { sourcePath: windowsChildPath(TEST_ROOT, 'Alpha'), name: 'Alpha', sizeBytes: 10 },
          ],
        },
      ],
    ])
  })

  it('dispatches a focused-pane command only once when a global window fallback is also active', async () => {
    const user = userEvent.setup()
    const startSpy = vi.fn(() => 'op-1')
    ipc.override('start_op', startSpy)
    useClipboardStore
      .getState()
      .setClipboard({ mode: 'copy', sourcePaneId: 'left', entries: [file('Alpha')] })
    seedPane({ entries: [file('Alpha')], focusedEntryId: 'Alpha' })

    // Mimic App.tsx's global window keydown fallback, which also resolves and
    // dispatches commands. The pane must stop propagation so this never fires a
    // second paste for one Ctrl+V (the duplicate-queue-entry regression).
    const fallback = (event: KeyboardEvent) => {
      const commandId = resolveCommandForEvent(event, useKeymapStore.getState().bindings)
      if (commandId) {
        executeCommand(commandId, 'left')
      }
    }
    window.addEventListener('keydown', fallback)
    onTestFinished(() => window.removeEventListener('keydown', fallback))

    render(<FilePane paneId="left" />)
    screen.getByLabelText('Left pane').focus()
    await user.keyboard('{Control>}v{/Control}')
    expect(startSpy.mock.calls).toEqual([
      [
        {
          kind: 'copy',
          destinationDir: DIR_PATH,
          items: [
            {
              sourcePath: windowsChildPath(TEST_ROOT, 'Alpha'),
              name: 'Alpha',
              sizeBytes: ENTRY_SIZE_BYTES,
            },
          ],
        },
      ],
    ])
  })

  it('selects every entry with Command+A on macOS', () => {
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedPane({ entries: [file('Alpha'), file('Beta')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)
    const pane = screen.getByLabelText('Left pane')
    pane.focus()

    fireEvent.keyDown(pane, { key: 'a', metaKey: true })

    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Alpha', 'Beta'])
  })

  it('suppresses pane shortcuts while an app-modal dialog is open', async () => {
    const user = userEvent.setup()
    const refreshSizes = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'refreshSizes', refreshSizes))
    seedPane({ entries: [folder('Alpha')], focusedEntryId: 'Alpha' })
    useActionDialogStore.getState().open({
      kind: 'delete',
      paneId: 'left',
      targets: [{ id: 'Alpha', name: 'Alpha', path: windowsChildPath(TEST_ROOT, 'Alpha') }],
    })

    render(<FilePane paneId="left" />)
    screen.getByLabelText('Left pane').focus()
    await user.keyboard('{Control>}r{/Control}')

    expect(refreshSizes).not.toHaveBeenCalled()
  })

  it('dims rows whose paths are currently cut in the app clipboard', () => {
    useClipboardStore
      .getState()
      .setClipboard({ mode: 'move', sourcePaneId: 'left', entries: [file('Alpha')] })
    seedPane({ entries: [file('Alpha'), file('Beta')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const cutRow = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    const normalRow = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Beta/ })

    // Cut items fade their cells, not the row (and its selection fill).
    expect(cutRow).not.toHaveClass('opacity-50')
    expect(cutRow.querySelector('.opacity-50')).not.toBeNull()
    expect(normalRow.querySelector('.opacity-50')).toBeNull()
  })

  it('requests native enrichment for the selected filesystem row without disturbing selection semantics', async () => {
    const user = userEvent.setup()
    const loadNativeMenu = vi.fn((payload: LoadNativeMenuRequest) => ({
      requestId: payload.requestId,
      items: [],
    }))
    ipc.override('load_native_menu', loadNativeMenu)
    seedPane({
      path: TEST_ROOT,
      entries: [file('Alpha'), folder('Beta')],
      focusedEntryId: 'Beta',
    })
    selectEntries('left', ['Beta'])

    render(
      <>
        <FilePane paneId="left" />
        <ContextMenu />
      </>,
    )

    await user.pointer({
      keys: '[MouseRight]',
      target: within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ }),
    })

    await waitFor(() => {
      expect(loadNativeMenu.mock.calls).toEqual([
        [
          {
            requestId: expect.any(String),
            targetKind: 'file',
            targetPath: windowsChildPath(TEST_ROOT, 'Alpha'),
            folderPath: TEST_ROOT,
            selectedPaths: [windowsChildPath(TEST_ROOT, 'Alpha')],
          },
        ],
      ])
    })
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['Alpha'])
  })
})
