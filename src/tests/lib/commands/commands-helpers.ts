import { act } from '@testing-library/react'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { useClipboardStore } from '@/stores/clipboard-store'
import { useErrorToastStore } from '@/stores/error-toast-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { usePropertiesDialogStore } from '@/stores/properties-dialog-store'
import { useSettingsStore } from '@/stores/settings-store'
import { testRootFile, testRootFolder } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { resetAppStores, setPaneState } from '@/tests/utils/stores'

export const ENTRY_SIZE_BYTES = 10
const ENTRY_ITEM_COUNT = 1

export function folder(name: string) {
  return testRootFolder(name, { itemCount: ENTRY_ITEM_COUNT })
}

export function file(name: string) {
  return testRootFile(name, { sizeBytes: ENTRY_SIZE_BYTES })
}

export function trashEntry(name: string) {
  return testRootFile(name, {
    sizeBytes: ENTRY_SIZE_BYTES,
    trashId: name,
    originalPath: windowsChildPath(TEST_ROOT, name),
  })
}

export function orphanTrashEntry(name: string) {
  return testRootFile(name, { sizeBytes: ENTRY_SIZE_BYTES, trashId: name })
}

export function resetCommandTestStores() {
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
}
