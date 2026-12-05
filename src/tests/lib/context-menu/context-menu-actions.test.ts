import { waitFor } from '@testing-library/react'
import { beforeEach, vi, onTestFinished } from 'vitest'
import { dispatchContextMenuAction } from '@/lib/context-menu/context-menu-actions'
import { ipc, captureFrontendLog, echoSavedConfig } from '@/tests/ipc-mock'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { useErrorToastStore } from '@/stores/error-toast-store'
import { usePanesStore } from '@/stores/panes-store'
import { usePropertiesDialogStore } from '@/stores/properties-dialog-store'
import type { DirectoryEntry } from '@/lib/types/ipc'
import { fileEntry } from '@/tests/utils/entry-fixtures'
import { useConfigStore } from '@/stores/config-store'
import { useTabsStore } from '@/stores/tabs-store'
import { stubStoreAction, resetAppStores, setPaneState } from '@/tests/utils/stores'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

function entry(overrides: Partial<DirectoryEntry> = {}): DirectoryEntry {
  return fileEntry(windowsChildPath(TEST_ROOT, 'Report.txt'), {
    id: 'report',
    sizeBytes: 2048,
    typeLabel: 'TXT file',
    modifiedAt: '2026-06-20T10:15:00Z',
    createdAt: '2026-06-01T10:15:00Z',
    attributes: ['Archive'],
    ...overrides,
  })
}

beforeEach(() => {
  resetAppStores()
  useActionDialogStore.getState().close()
  useErrorToastStore.getState().dismiss()
  usePropertiesDialogStore.getState().close()
  setPaneState('left', { path: TEST_ROOT, entries: [entry()] })
})

describe('dispatchContextMenuAction', () => {
  it('dispatches tab locking and favourite mutations through their typed stores', async () => {
    echoSavedConfig()
    const tabId = useTabsStore.getState().panes.left.tabs[0].id
    dispatchContextMenuAction('left', { kind: 'set-tab-locked', tabId: tabId, locked: true })
    expect(useTabsStore.getState().panes.left.tabs[0].locked).toBe(true)

    dispatchContextMenuAction('left', { kind: 'add-favourite', path: TEST_ROOT })
    await waitFor(() => expect(useConfigStore.getState().favourites).toEqual([TEST_ROOT]))
    dispatchContextMenuAction('left', { kind: 'rename-favourite', path: TEST_ROOT })
    expect(useConfigStore.getState().renamingFavourite).toBe(TEST_ROOT)
    dispatchContextMenuAction('left', { kind: 'remove-favourite', path: TEST_ROOT })
    await waitFor(() => expect(useConfigStore.getState().favourites).toEqual([]))
  })

  it('dispatches closing tabs beside a tab to the panes store', () => {
    const closeTabsBeside = vi.fn()
    onTestFinished(stubStoreAction(usePanesStore, 'closeTabsBeside', closeTabsBeside))

    dispatchContextMenuAction('left', { kind: 'close-tabs-beside', tabId: 'tab', side: 'right' })

    expect(closeTabsBeside).toHaveBeenCalledWith('left', 'tab', 'right')
  })

  it('navigates the current pane in place for the current-pane destination', () => {
    const navigatePane = vi.fn()
    onTestFinished(stubStoreAction(usePanesStore, 'navigatePane', navigatePane))

    dispatchContextMenuAction('left', {
      kind: 'navigate',
      path: windowsChildPath(TEST_ROOT, 'Sub'),
      destination: 'current-pane',
    })

    expect(navigatePane).toHaveBeenCalledWith('left', windowsChildPath(TEST_ROOT, 'Sub'))
  })

  it('opens a new tab in the opposite pane for the other-pane destination', () => {
    const openTabFromPath = vi.fn()
    const navigatePane = vi.fn()
    onTestFinished(stubStoreAction(usePanesStore, 'openTabFromPath', openTabFromPath))
    onTestFinished(stubStoreAction(usePanesStore, 'navigatePane', navigatePane))

    dispatchContextMenuAction('left', {
      kind: 'navigate',
      path: windowsChildPath(TEST_ROOT, 'Sub'),
      destination: 'other-pane',
    })

    expect(openTabFromPath).toHaveBeenCalledWith('right', windowsChildPath(TEST_ROOT, 'Sub'))
    expect(navigatePane).not.toHaveBeenCalled()
  })

  it('opens a new tab in an explicitly targeted pane', () => {
    const openTabFromPath = vi.fn()
    onTestFinished(stubStoreAction(usePanesStore, 'openTabFromPath', openTabFromPath))

    dispatchContextMenuAction('left', {
      kind: 'open-path-in-explicit-pane',
      path: windowsChildPath(TEST_ROOT, 'Sub'),
      paneId: 'right',
    })

    expect(openTabFromPath).toHaveBeenCalledWith('right', windowsChildPath(TEST_ROOT, 'Sub'))
  })

  it('routes tab movement through the shared panes lifecycle', () => {
    const moveTab = vi.fn(() => Promise.resolve({ kind: 'none' as const }))
    onTestFinished(stubStoreAction(usePanesStore, 'moveTab', moveTab))

    dispatchContextMenuAction('left', {
      kind: 'move-tab',
      tabId: 'left-tab-1',
      destinationPaneId: 'right',
      destinationIndex: 2,
    })

    expect(moveTab).toHaveBeenCalledWith({
      sourcePaneId: 'left',
      tabId: 'left-tab-1',
      destinationPaneId: 'right',
      destinationIndex: 2,
    })
  })

  it('copies newline-delimited paths to the text clipboard for Copy as path', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    dispatchContextMenuAction('left', {
      kind: 'copy-paths',
      paths: [
        windowsChildPath(TEST_ROOT, 'Report.txt'),
        windowsChildPath(TEST_ROOT, 'Archive.zip'),
      ],
    })

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        `${windowsChildPath(TEST_ROOT, 'Report.txt')}\n${windowsChildPath(TEST_ROOT, 'Archive.zip')}`,
      )
    })
  })

  it('routes Open With through IPC when selected from the menu', async () => {
    const openWith = vi.fn(() => ({ handled: true }))
    ipc.override('open_with', openWith)

    dispatchContextMenuAction('left', {
      kind: 'open-with',
      path: windowsChildPath(TEST_ROOT, 'Report.txt'),
    })

    expect(openWith).toHaveBeenCalledWith({ path: windowsChildPath(TEST_ROOT, 'Report.txt') })
  })

  it('logs unsupported Open With without falling back to default open', async () => {
    const openWith = vi.fn(() => ({ handled: false, message: 'unsupported' }))
    const openPath = vi.fn(() => undefined)
    const frontendLog = captureFrontendLog()
    ipc.override('open_with', openWith)
    ipc.override('open_path', openPath)

    dispatchContextMenuAction('left', {
      kind: 'open-with',
      path: windowsChildPath(TEST_ROOT, 'Report.txt'),
    })

    await waitFor(() => {
      expect(frontendLog).toHaveBeenCalledWith(
        expect.objectContaining({ level: 'warn', message: 'open_with unavailable' }),
      )
    })
    expect(openPath).not.toHaveBeenCalled()
  })

  it('opens the fallback properties dialog when native properties are unavailable', async () => {
    ipc.override('show_properties', () => ({ handled: false, message: 'unsupported' }))

    dispatchContextMenuAction('left', {
      kind: 'properties',
      items: [entry()],
    })
    await waitFor(() => {
      expect(usePropertiesDialogStore.getState().dialog).toMatchObject({
        items: [expect.objectContaining({ path: windowsChildPath(TEST_ROOT, 'Report.txt') })],
      })
    })
  })

  it('opens archive confirmation dialogs for compress and extract actions', () => {
    dispatchContextMenuAction('left', {
      kind: 'compress',
      paths: [windowsChildPath(TEST_ROOT, 'Report.txt')],
      destinationDir: TEST_ROOT,
    })
    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'archiveConfirm',
      operation: 'compress',
      destinationDir: TEST_ROOT,
      targets: [{ name: 'Report.txt', path: windowsChildPath(TEST_ROOT, 'Report.txt') }],
    })

    dispatchContextMenuAction('left', {
      kind: 'extract',
      paths: [windowsChildPath(TEST_ROOT, 'Archive.zip')],
      destinationDir: TEST_ROOT,
    })
    expect(useActionDialogStore.getState().dialog).toMatchObject({
      kind: 'archiveConfirm',
      operation: 'extract',
      destinationDir: TEST_ROOT,
      targets: [
        { name: 'Archive.zip', path: windowsChildPath(TEST_ROOT, 'Archive.zip'), sizeBytes: 0 },
      ],
    })
  })

  it('logs unsupported share and routes native actions through IPC quietly', async () => {
    const frontendLog = captureFrontendLog()
    const invokeNative = vi.fn(() => ({ handled: true }))
    ipc.override('invoke_native_menu_action', invokeNative)

    dispatchContextMenuAction('left', {
      kind: 'share',
      paths: [windowsChildPath(TEST_ROOT, 'Report.txt')],
    })
    dispatchContextMenuAction('left', {
      kind: 'invoke-native',
      token: 'native-token',
    })

    await Promise.resolve()

    expect(invokeNative).toHaveBeenCalledWith({ token: 'native-token' })
    expect(frontendLog).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'info', message: 'share command unavailable' }),
    )
  })

  it('ejects a removable volume through IPC when selected from the tree menu', async () => {
    const ejectVolume = vi.fn(() => ({ handled: true, message: null }))
    ipc.override('eject_volume', ejectVolume)

    dispatchContextMenuAction('left', {
      kind: 'eject-volume',
      mountRoot: 'E:\\',
    })

    await waitFor(() => {
      expect(ejectVolume).toHaveBeenCalledWith({ mountRoot: 'E:\\' })
    })
    expect(useErrorToastStore.getState().message).toBeNull()
  })

  it('surfaces an error toast when ejecting a volume fails', async () => {
    ipc.override('eject_volume', () => ({ handled: false, message: 'disk in use' }))

    dispatchContextMenuAction('left', {
      kind: 'eject-volume',
      mountRoot: 'E:\\',
    })

    await waitFor(() => {
      expect(useErrorToastStore.getState().message).toBe('disk in use')
    })
  })
})
