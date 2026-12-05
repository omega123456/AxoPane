import { fireEvent, render } from '@testing-library/react'
import { vi } from 'vitest'
import { FilePane } from '@/components/pane/FilePane'
import { CommandBar } from '@/components/shell/CommandBar'
import { useActionDialogStore } from '@/stores/action-dialog-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { useNativeMenuWarmStore } from '@/stores/native-menu-warm-store'
import type { PaneState } from '@/types/pane'
import { testRootFile, testRootFolder } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { resetAppStores, setPaneState } from '@/tests/utils/stores'

export const DIR_PATH = windowsChildPath(TEST_ROOT, 'dir')
export const ENTRY_SIZE_BYTES = 10
const ENTRY_ITEM_COUNT = 1

export function folder(name: string) {
  return testRootFolder(name, { itemCount: ENTRY_ITEM_COUNT })
}

export function file(name: string) {
  return testRootFile(name, { sizeBytes: ENTRY_SIZE_BYTES })
}

export function seedPane(patch: Partial<PaneState>) {
  setPaneState('left', { path: DIR_PATH, ...patch })
}

export function resetFilePaneTestStores() {
  resetAppStores()
  useInlineRenameStore.getState().reset()
  useActionDialogStore.getState().close()
  useNativeMenuWarmStore.getState().resetWarmedTypeKeys()
}

export function restoreRealTimers() {
  vi.useRealTimers()
}

export function renderWithCommandBar() {
  return render(
    <>
      <CommandBar theme="light" setTheme={() => undefined} />
      <FilePane paneId="left" />
    </>,
  )
}

export function renderBothPanes() {
  return render(
    <>
      <FilePane paneId="left" />
      <FilePane paneId="right" />
    </>,
  )
}

export function doubleClick(target: Element, detail: number, timeStamp: number) {
  const event = new MouseEvent('dblclick', { bubbles: true, detail: detail })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  fireEvent(target, event)
}

export function clickAt(target: Element, timeStamp: number) {
  const event = new MouseEvent('click', { bubbles: true, detail: 1 })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  fireEvent(target, event)
}
