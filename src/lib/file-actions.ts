import { createFile, createFolder, pasteClipboardContent, renameEntry } from '@/lib/ipc/commands'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { activeTab } from '@/stores/tabs-store'
import { usePanesStore } from '@/stores/panes-store'
import { singleEntrySelection, useSelectionStore } from '@/stores/selection-store'
import type { PaneId } from '@/types/pane'
import type { DirectoryEntry } from '@/lib/types/ipc'

function paneEntryAt(paneId: PaneId, path: string): DirectoryEntry | undefined {
  return usePanesStore.getState().panes[paneId].entries.find((item) => item.path === path)
}

function patchAndFocus(
  paneId: PaneId,
  options: {
    changed?: DirectoryEntry[]
    removed?: string[]
    focusPath?: string
  },
) {
  const store = usePanesStore.getState()
  const pane = store.panes[paneId]

  store.applyDirPatch({
    tabId: activeTab(paneId).id,
    path: pane.path,
    reason: 'watch',
    changed: (options.changed ?? []).map((entry) => ({ path: entry.path, entry })),
    removed: options.removed ?? [],
  })

  const focusPath = options.focusPath
  if (!focusPath) {
    return
  }

  const entry = paneEntryAt(paneId, focusPath)
  if (entry) {
    usePanesStore.getState().setFocusedEntry(paneId, entry.id)
    useSelectionStore.getState().setSelection(paneId, singleEntrySelection(entry.id))
  }
}

export async function createFolderInPane(paneId: PaneId, name: string) {
  const parent = usePanesStore.getState().panes[paneId].path
  const entry = await createFolder({ parent, name })
  patchAndFocus(paneId, { changed: [entry], focusPath: entry.path })
}

export async function createFileInPane(paneId: PaneId, name: string) {
  const parent = usePanesStore.getState().panes[paneId].path
  const entry = await createFile({ parent, name })
  patchAndFocus(paneId, { changed: [entry], focusPath: entry.path })
}

export async function renameEntryInPane(paneId: PaneId, path: string, newName: string) {
  const entry = await renameEntry({ path, newName })
  patchAndFocus(paneId, { changed: [entry], removed: [path], focusPath: entry.path })
}

function beginRenameAt(paneId: PaneId, path: string) {
  const entry = paneEntryAt(paneId, path)
  if (!entry) {
    return
  }
  useInlineRenameStore.getState().beginRename({
    paneId,
    entryId: entry.id,
    path: entry.path,
    initialValue: entry.name,
  })
}

export type PasteTarget = {
  paneId: PaneId
  destinationDir: string
}

export async function pasteContentInPane({
  paneId,
  destinationDir,
}: PasteTarget): Promise<DirectoryEntry | null> {
  const entry = await pasteClipboardContent({ destinationDir })
  if (!entry) {
    return null
  }

  const paneStillShowsDestination = usePanesStore.getState().panes[paneId].path === destinationDir
  if (paneStillShowsDestination) {
    patchAndFocus(paneId, { changed: [entry], focusPath: entry.path })
    beginRenameAt(paneId, entry.path)
  }
  return entry
}
