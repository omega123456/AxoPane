import { log } from '@/lib/app-log-commands'
import { pasteContentInPane, type PasteTarget } from '@/lib/file-actions'
import { clearFileClipboard } from '@/lib/ipc/commands'
import { startOp } from '@/lib/queue-commands'
import { useClipboardStore, type ClipboardSnapshot } from '@/stores/clipboard-store'
import { useErrorToastStore } from '@/stores/error-toast-store'
import type { PaneId } from '@/types/pane'

const NOTHING_TO_PASTE_MESSAGE = 'The clipboard has no files, text or picture to paste.'

function clearClipboardAfterMove(paneId: PaneId) {
  useClipboardStore.getState().clearClipboard()
  void clearFileClipboard().catch((error) => {
    log.warn('clear file clipboard failed', { paneId, error })
  })
}

async function pasteFiles(target: PasteTarget, { mode, entries }: ClipboardSnapshot) {
  await startOp({
    kind: mode,
    destinationDir: target.destinationDir,
    items: entries.map((item) => ({
      sourcePath: item.path,
      name: item.name,
      sizeBytes: item.sizeBytes ?? 0,
    })),
  })
  if (mode === 'move') {
    clearClipboardAfterMove(target.paneId)
  }
}

async function pasteContent(target: PasteTarget) {
  const pastedEntry = await pasteContentInPane(target)
  if (!pastedEntry) {
    useErrorToastStore.getState().show(NOTHING_TO_PASTE_MESSAGE)
  }
}

export async function pasteInto(target: PasteTarget) {
  await useClipboardStore.getState().syncBeforePaste()
  const clipboard = useClipboardStore.getState().snapshot
  if (clipboard) {
    await pasteFiles(target, clipboard)
    return
  }
  await pasteContent(target)
}
