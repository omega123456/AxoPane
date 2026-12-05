import { describe, expect, it } from 'vitest'
import type { TreeNodeState } from '@/stores/panes/pane-state'
import { applyTreeDirPatch, reconcileTreeWithListing } from '@/stores/panes/tree-dir-patch'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'

function node(path: string, overrides: Partial<TreeNodeState> = {}): TreeNodeState {
  return {
    id: path,
    name: path.split('/').at(-1) || path,
    path: path,
    parentPath: null,
    children: [],
    expanded: false,
    loaded: false,
    ...overrides,
  }
}

describe('tree dir patch', () => {
  it('folds pane patches into a loaded node and ignores unloaded ones', () => {
    const treeNodes = {
      '/root': node('/root', { loaded: true, children: ['/root/old'] }),
      '/root/old': node('/root/old', { parentPath: '/root', children: ['/root/old/deep'] }),
      '/root/old/deep': node('/root/old/deep', { parentPath: '/root/old' }),
    }
    const event = {
      tabId: 't',
      path: '/root',
      reason: 'watch' as const,
      removed: ['/root/old'],
      changed: [
        { path: '/root/zeta', entry: directoryEntry('/root/zeta') },
        { path: '/root/alpha', entry: directoryEntry('/root/alpha') },
        { path: '/root/file', entry: fileEntry('/root/file') },
        { path: '/root/.hidden', entry: directoryEntry('/root/.hidden', { isHidden: true }) },
      ],
    }
    const next = applyTreeDirPatch({ treeNodes: treeNodes, showHiddenFiles: false }, event)
    expect(next?.['/root'].children).toEqual(['/root/alpha', '/root/zeta'])
    expect(next?.['/root/old']).toBeUndefined()
    expect(next?.['/root/old/deep']).toBeUndefined()

    const fileOnly = { ...event, removed: [], changed: [event.changed[2]] }
    expect(applyTreeDirPatch({ treeNodes: treeNodes, showHiddenFiles: false }, fileOnly)).toBeNull()
    const unloaded = { '/root': node('/root') }
    expect(applyTreeDirPatch({ treeNodes: unloaded, showHiddenFiles: false }, event)).toBeNull()
    expect(applyTreeDirPatch({ treeNodes: {}, showHiddenFiles: false }, event)).toBeNull()
  })

  it('reconciles a loaded node with a complete listing of its folder', () => {
    const treeNodes = {
      '/root': node('/root', { loaded: true, children: ['/root/deleted', '/root/kept'] }),
      '/root/deleted': node('/root/deleted', {
        parentPath: '/root',
        children: ['/root/deleted/x'],
      }),
      '/root/deleted/x': node('/root/deleted/x', { parentPath: '/root/deleted' }),
      '/root/kept': node('/root/kept', { parentPath: '/root', expanded: true }),
    }
    const listing = {
      path: '/root',
      entries: [directoryEntry('/root/kept'), directoryEntry('/root/new'), fileEntry('/root/f')],
      filter: '',
    }
    const next = reconcileTreeWithListing({ treeNodes: treeNodes, showHiddenFiles: false }, listing)
    expect(next?.['/root'].children).toEqual(['/root/kept', '/root/new'])
    expect(next?.['/root/deleted']).toBeUndefined()
    expect(next?.['/root/deleted/x']).toBeUndefined()
    expect(next?.['/root/kept']).toBe(treeNodes['/root/kept'])
  })

  it('leaves the tree untouched when it already matches the listing', () => {
    const treeNodes = {
      '/root': node('/root', { loaded: true, children: ['/root/kept'] }),
      '/root/kept': node('/root/kept', { parentPath: '/root' }),
    }
    const listing = { path: '/root', entries: [directoryEntry('/root/kept')], filter: '' }
    expect(
      reconcileTreeWithListing({ treeNodes: treeNodes, showHiddenFiles: false }, listing),
    ).toBeNull()
    const unloaded = { '/root': node('/root') }
    expect(
      reconcileTreeWithListing({ treeNodes: unloaded, showHiddenFiles: false }, listing),
    ).toBeNull()
    expect(reconcileTreeWithListing({ treeNodes: {}, showHiddenFiles: false }, listing)).toBeNull()
  })

  it('only prunes folders a filtered listing could have shown', () => {
    const treeNodes = {
      '/root': node('/root', {
        loaded: true,
        children: ['/root/cpu-s1', '/root/maps', '/root/profile-s1'],
      }),
    }
    const listing = { path: '/root', entries: [directoryEntry('/root/profile-s1')], filter: 'S1' }
    const next = reconcileTreeWithListing({ treeNodes: treeNodes, showHiddenFiles: false }, listing)
    expect(next?.['/root'].children).toEqual(['/root/maps', '/root/profile-s1'])
  })
})
