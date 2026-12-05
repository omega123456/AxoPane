import type { TreeNodeState, TreeNodes } from '@/stores/panes/pane-state'
import { entryNameOf } from './entry-fixtures'

export function treeNode(path: string, overrides: Partial<TreeNodeState> = {}): TreeNodeState {
  return {
    id: path,
    name: entryNameOf(path),
    path: path,
    parentPath: null,
    children: [],
    expanded: false,
    loaded: true,
    ...overrides,
  }
}

export function treeOf(...nodes: TreeNodeState[]): TreeNodes {
  return Object.fromEntries(nodes.map((node) => [node.path, node]))
}
