import { echoSavedSession, ipc } from '@/tests/ipc-mock'
import { getParentPath, usePanesStore } from '@/stores/panes-store'
import { useTabsStore } from '@/stores/tabs-store'
import { useConfigStore } from '@/stores/config-store'
import type { TreeNodeState } from '@/stores/panes/pane-state'
import type {
  BeginNavigationRequest,
  DirectoryEntry,
  DirPatchEvent,
  ListDirRequest,
  ListDirResponse,
  ListTreeChildrenRequest,
  ListTreeChildrenResponse,
  VolumeInfo,
} from '@/lib/types/ipc'
import { directoryEntry, entryNameOf, fileEntry } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { EVERYTHING_INDEX_UNAVAILABLE } from '@/tests/utils/index-status-fixtures'
import { listingsByPath, routeByPath, type ListingsByPath } from '@/tests/utils/listings'
import { resetAppStores } from '@/tests/utils/stores'
import { beginSessionResponse, sessionBaseline } from '@/tests/utils/session-fixtures'

type SessionResponderSpec = {
  entries: DirectoryEntry[]
  sessionId: number
}

export const FAILING_PATH = 'C:\\fail'
export const ACCESS_DENIED = 'Access is denied'
export const FILTER_AND_SESSION_DEBOUNCE_MS = 250

export function folderAt(path: string): DirectoryEntry {
  return directoryEntry(path, { itemCount: 1 })
}

export function fileAt(path: string): DirectoryEntry {
  return fileEntry(path, { sizeBytes: 100 })
}

export function rootFolder(name: string): DirectoryEntry {
  return { ...folderAt(windowsChildPath(TEST_ROOT, name)), id: name }
}

export function rootFile(name: string): DirectoryEntry {
  return { ...fileAt(windowsChildPath(TEST_ROOT, name)), id: name }
}

export function treeNode(path: string, overrides: Partial<TreeNodeState> = {}): TreeNodeState {
  return {
    id: path,
    name: entryNameOf(path),
    path: path,
    parentPath: getParentPath(path),
    children: [],
    expanded: false,
    loaded: false,
    ...overrides,
  }
}

function denyAccess(): never {
  throw new Error(ACCESS_DENIED)
}

function rootListing(request: ListDirRequest): ListDirResponse {
  return { path: request.path, entries: [rootFolder('Alpha'), rootFile('Beta')] }
}

function rootTreeChildren(request: ListTreeChildrenRequest): ListTreeChildrenResponse {
  return {
    path: request.path,
    children: [
      { name: 'Alpha', path: windowsChildPath(TEST_ROOT, 'Alpha'), expandability: 'empty' },
    ],
  }
}

export const responder = routeByPath<ListDirRequest, ListDirResponse>(
  { [FAILING_PATH]: denyAccess },
  rootListing,
)

export const treeResponder = routeByPath<ListTreeChildrenRequest, ListTreeChildrenResponse>(
  { [FAILING_PATH]: denyAccess },
  rootTreeChildren,
)

export function serveRootListings(entriesByPath: ListingsByPath) {
  ipc.override('list_dir', listingsByPath(entriesByPath, responder))
}

export function overrideTreeChildren(childPathByParent: Record<string, string>) {
  ipc.override('list_tree_children', (request) => {
    const childPath = childPathByParent[request.path]
    if (childPath === undefined) {
      return { path: request.path, children: [] }
    }
    const expandability = childPath in childPathByParent ? 'nonEmpty' : 'empty'
    return {
      path: request.path,
      children: [{ name: childPath, path: childPath, expandability: expandability }],
    }
  })
}

export function initializeBothPanesAt(path: string, volumes: VolumeInfo[]) {
  usePanesStore.getState().initialize({
    session: { activePane: 'left', leftPath: path, rightPath: path },
    showHiddenFiles: false,
    folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
    volumes: volumes,
  })
}

export function leftTabId() {
  return useTabsStore.getState().panes.left.tabs[0].id
}

export function applyLeftWatchPatch(
  path: string,
  change: Pick<DirPatchEvent, 'changed' | 'removed'>,
) {
  usePanesStore
    .getState()
    .applyDirPatch({ tabId: leftTabId(), path: path, reason: 'watch', ...change })
}

export function sessionResponder(spec: SessionResponderSpec) {
  return (request: BeginNavigationRequest) =>
    beginSessionResponse({
      paneId: request.paneId,
      tabId: request.tabId,
      path: request.path,
      entries: spec.entries,
      baseline: sessionBaseline({ sessionId: spec.sessionId, navigationRevision: spec.sessionId }),
    })
}

export function visibleRows(startIndex: number, endIndex: number) {
  return { startIndex: startIndex, endIndex: endIndex, viewportCount: 0 }
}

export function resetPanesStoreTest() {
  ipc.install()
  resetAppStores()
  useConfigStore.setState({ autoFolderSize: true })
  ipc.override('list_dir', responder)
  ipc.override('list_tree_children', treeResponder)
  echoSavedSession()
}
