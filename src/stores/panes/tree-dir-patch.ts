import type { DirectoryEntry, DirPatchEvent } from '@/lib/types/ipc'
import { pathKey, pathsMatch } from '@/lib/path-compare'
import { basenameFromPath } from '@/stores/panes/pane-paths'
import {
  isHiddenFromView,
  nameMatchesFilter,
  type PanesData,
  type TreeNodeState,
  type TreeNodes,
} from '@/stores/panes/pane-state'
import { UNKNOWN_EXPANDABILITY } from '@/stores/panes/tree-state'
import { compareNaturally } from '@/lib/natural-order'

function treeNodeKeyForPath(treeNodes: TreeNodes, path: string) {
  if (treeNodes[path]) {
    return path
  }
  return Object.keys(treeNodes).find((nodePath) => pathsMatch(nodePath, path)) ?? null
}

function treeNodeAtPath(treeNodes: TreeNodes, path: string) {
  const nodeKey = treeNodeKeyForPath(treeNodes, path)
  return nodeKey ? treeNodes[nodeKey] : undefined
}

function childPathInList(children: string[], path: string) {
  return children.find((childPath) => pathsMatch(childPath, path)) ?? null
}

function collectTreeSubtreePaths(treeNodes: TreeNodes, path: string, collected: Set<string>) {
  if (collected.has(path)) {
    return
  }
  collected.add(path)
  for (const childPath of treeNodes[path]?.children ?? []) {
    collectTreeSubtreePaths(treeNodes, childPath, collected)
  }
}

function treeChildName(treeNodes: TreeNodes, path: string) {
  return treeNodes[path]?.name ?? basenameFromPath(path)
}

function compareTreeChildPaths(treeNodes: TreeNodes, leftPath: string, rightPath: string) {
  return compareNaturally(treeChildName(treeNodes, leftPath), treeChildName(treeNodes, rightPath))
}

function visibleDirectory(entry: DirectoryEntry | null, showHiddenFiles: boolean) {
  if (!entry?.isDir) {
    return null
  }
  return isHiddenFromView(entry, showHiddenFiles) ? null : entry
}

function inheritedExpandability(
  previous: TreeNodeState | undefined,
  existing: TreeNodeState | undefined,
) {
  return previous?.expandability ?? existing?.expandability ?? UNKNOWN_EXPANDABILITY
}

function inheritedTreeNodeState(
  previous: TreeNodeState | undefined,
  existing: TreeNodeState | undefined,
) {
  const source = previous ?? existing
  return {
    children: source?.children ?? [],
    expanded: source?.expanded ?? false,
    loaded: source?.loaded ?? false,
    expandability: inheritedExpandability(previous, existing),
  }
}

class TreePatchDraft {
  private treeNodes: TreeNodes
  private children: string[]

  constructor(
    private readonly original: TreeNodes,
    private readonly parentKey: string,
    private readonly parent: TreeNodeState,
  ) {
    this.treeNodes = original
    this.children = parent.children
  }

  nodeAt(path: string) {
    return treeNodeAtPath(this.treeNodes, path)
  }

  removeChild(path: string, pruneSubtree: boolean) {
    const childPath = childPathInList(this.children, path)
    if (childPath) {
      this.children = this.children.filter((candidate) => !pathsMatch(candidate, path))
    }
    if (pruneSubtree) {
      this.pruneSubtree(path, childPath !== null)
    }
  }

  upsertDirectory(entry: DirectoryEntry, previous: TreeNodeState | undefined) {
    const existingKey = treeNodeKeyForPath(this.treeNodes, entry.path)
    const existing = existingKey ? this.treeNodes[existingKey] : undefined
    const treeNodes = this.writableNodes()
    const isRekeyed = existingKey !== null && existingKey !== entry.path
    if (isRekeyed) {
      delete treeNodes[existingKey]
    }
    treeNodes[entry.path] = {
      id: entry.path,
      name: entry.name,
      path: entry.path,
      parentPath: this.parent.path,
      ...inheritedTreeNodeState(previous, existing),
      lastAccess: Date.now(),
    }
    if (!childPathInList(this.children, entry.path)) {
      this.writableChildren().push(entry.path)
    }
  }

  result(): TreeNodes | null {
    if (this.children !== this.parent.children) {
      this.commitChildren()
    }
    return this.treeNodes === this.original ? null : this.treeNodes
  }

  private commitChildren() {
    const treeNodes = this.writableNodes()
    const uniqueChildren = Array.from(new Set(this.children))
    treeNodes[this.parentKey] = {
      ...this.parent,
      children: uniqueChildren.sort((left, right) => compareTreeChildPaths(treeNodes, left, right)),
    }
  }

  private pruneSubtree(path: string, wasListedChild: boolean) {
    const nodeKey = treeNodeKeyForPath(this.treeNodes, path)
    if (!nodeKey) {
      return
    }
    const node = this.treeNodes[nodeKey]
    const belongsToParent = pathsMatch(node.parentPath ?? '', this.parent.path)
    const isParentChild = belongsToParent || wasListedChild
    if (!isParentChild) {
      return
    }
    const doomed = new Set<string>()
    collectTreeSubtreePaths(this.treeNodes, nodeKey, doomed)
    const treeNodes = this.writableNodes()
    for (const doomedPath of doomed) {
      delete treeNodes[doomedPath]
    }
  }

  private writableNodes() {
    if (this.treeNodes === this.original) {
      this.treeNodes = { ...this.original }
    }
    return this.treeNodes
  }

  private writableChildren() {
    if (this.children === this.parent.children) {
      this.children = [...this.parent.children]
    }
    return this.children
  }
}

type TreePatchState = Pick<PanesData, 'treeNodes' | 'showHiddenFiles'>

type TreeFolderChanges = Pick<DirPatchEvent, 'path' | 'changed' | 'removed'>

export type CompleteFolderListing = {
  path: string
  entries: DirectoryEntry[]
  filter: string
}

export function applyTreeDirPatch(
  state: TreePatchState,
  changes: TreeFolderChanges,
): TreeNodes | null {
  const parentKey = treeNodeKeyForPath(state.treeNodes, changes.path)
  if (!parentKey) {
    return null
  }
  const parent = state.treeNodes[parentKey]
  if (!parent.loaded) {
    return null
  }

  const draft = new TreePatchDraft(state.treeNodes, parentKey, parent)
  for (const path of changes.removed) {
    draft.removeChild(path, true)
  }
  for (const change of changes.changed) {
    const directory = visibleDirectory(change.entry, state.showHiddenFiles)
    const previous = draft.nodeAt(change.path)
    draft.removeChild(change.path, directory === null)
    if (directory) {
      draft.upsertDirectory(directory, previous)
    }
  }
  return draft.result()
}

function folderPathKeys(entries: DirectoryEntry[]) {
  const folders = entries.filter((entry) => entry.isDir)
  return new Set(folders.map((folder) => pathKey(folder.path)))
}

function treeChildrenMissingFromListing(
  treeNodes: TreeNodes,
  parent: TreeNodeState,
  listing: CompleteFolderListing,
) {
  const listedFolderKeys = folderPathKeys(listing.entries)
  const listingCouldShow = (childPath: string) =>
    nameMatchesFilter(treeChildName(treeNodes, childPath), listing.filter)
  const isUnlisted = (childPath: string) => !listedFolderKeys.has(pathKey(childPath))
  return parent.children.filter(listingCouldShow).filter(isUnlisted)
}

function listedFoldersMissingFromTree(parent: TreeNodeState, listing: CompleteFolderListing) {
  const treeChildKeys = new Set(parent.children.map((childPath) => pathKey(childPath)))
  const isMissingFromTree = (folder: DirectoryEntry) => !treeChildKeys.has(pathKey(folder.path))
  return listing.entries
    .filter((entry) => entry.isDir)
    .filter(isMissingFromTree)
    .map((folder) => ({ path: folder.path, entry: folder }))
}

export function reconcileTreeWithListing(
  state: TreePatchState,
  listing: CompleteFolderListing,
): TreeNodes | null {
  const parent = treeNodeAtPath(state.treeNodes, listing.path)
  if (!parent) {
    return null
  }
  return applyTreeDirPatch(state, {
    path: listing.path,
    changed: listedFoldersMissingFromTree(parent, listing),
    removed: treeChildrenMissingFromListing(state.treeNodes, parent, listing),
  })
}
