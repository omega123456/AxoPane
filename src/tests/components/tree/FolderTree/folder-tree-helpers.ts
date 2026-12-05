import { fireEvent, screen } from '@testing-library/react'
import { expect } from 'vitest'
import { useContextMenuStore } from '@/stores/context-menu-store'
import { useDragStore } from '@/stores/drag-store'
import { usePanesStore } from '@/stores/panes-store'
import type { VolumeInfo } from '@/lib/types/ipc'
import type { TreeNodeState } from '@/stores/panes/pane-state'
import { requireHtmlElement } from '@/tests/utils/assertions'
import { EVERYTHING_INDEX_UNAVAILABLE } from '@/tests/utils/index-status-fixtures'
import { resetAppStores } from '@/tests/utils/stores'
import { treeOf } from '@/tests/utils/tree-fixtures'
import { volumeInfo } from '@/tests/utils/volume-fixtures'

const WINDOWS_VOLUMES = [
  volumeInfo(),
  volumeInfo({ mountRoot: 'E:\\', label: 'USB Stick', isRemovable: true }),
  volumeInfo({ mountRoot: 'Z:\\', label: 'Share', isNetwork: true }),
]

const MAC_VOLUMES = [
  volumeInfo({ mountRoot: '/', label: 'Macintosh HD' }),
  volumeInfo({ mountRoot: '/Volumes/Untitled', label: 'Untitled', isRemovable: true }),
]

export const SCROLL_PAST_CHAIN_PX = 420

export function resetFolderTreeTestStores() {
  resetAppStores()
  useDragStore.getState().end()
  useContextMenuStore.setState({ menu: null })
}

export function treeRow(label: string) {
  return requireHtmlElement(
    screen.getByText(label, { selector: 'span' }).closest('[data-tree-row]'),
    `tree row "${label}"`,
  )
}

export function scrollTreeTo(scrollTop: number) {
  const scroll = screen.getByTestId('folder-tree-scroll')
  scroll.scrollTop = scrollTop
  fireEvent.scroll(scroll)
}

export function pinnedRows() {
  return screen.queryAllByTestId('tree-pinned-row')
}

export function expectPinnedRowsStackedDownward(pinned: HTMLElement[]) {
  const tops = pinned.map((row) => Number.parseFloat(row.style.top))
  const zIndexes = pinned.map((row) => Number(row.style.zIndex))
  for (let index = 1; index < pinned.length; index += 1) {
    expect(tops[index]).toBeGreaterThan(tops[index - 1])
    expect(zIndexes[index]).toBeGreaterThan(zIndexes[index - 1])
  }
}

export function initializeWithVolumes(sessionPath: string, volumes: VolumeInfo[]) {
  usePanesStore.getState().initialize({
    session: { activePane: 'left', leftPath: sessionPath, rightPath: sessionPath },
    showHiddenFiles: false,
    folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
    volumes: volumes,
  })
}

export function seedVolumes() {
  initializeWithVolumes('.', WINDOWS_VOLUMES)
}

export function seedMacVolumes() {
  initializeWithVolumes('/', MAC_VOLUMES)
}

export function patchedTreeNode(path: string, patch: Partial<TreeNodeState>): TreeNodeState {
  return { ...usePanesStore.getState().treeNodes[path], ...patch }
}

export function expandedRoot(rootPath: string, children: string[]) {
  return patchedTreeNode(rootPath, { children: children, expanded: true, loaded: true })
}

export function addTreeNodes(...nodes: TreeNodeState[]) {
  usePanesStore.setState((state) => ({ treeNodes: { ...state.treeNodes, ...treeOf(...nodes) } }))
}
