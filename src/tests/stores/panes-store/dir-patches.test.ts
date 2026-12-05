import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { setPaneState } from '@/tests/utils/stores'
import {
  applyLeftWatchPatch,
  resetPanesStoreTest,
  rootFile,
  rootFolder,
  treeNode,
  treeResponder,
} from './panes-store-helpers'

describe('panes-store directory patches', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('ignores a dir patch for a non-current path', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    const before = usePanesStore.getState().panes.left.entries
    applyLeftWatchPatch('C:\\elsewhere', {
      changed: [{ path: 'C:\\elsewhere\\x', entry: rootFolder('x') }],
      removed: [],
    })
    expect(usePanesStore.getState().panes.left.entries).toBe(before)
  })

  it('binary-inserts a new folder into its sorted slot without re-mapping untouched rows', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [
        rootFolder('Alpha'),
        rootFolder('Charlie'),
        rootFile('mango.txt'),
        rootFile('zebra.txt'),
      ],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    const before = usePanesStore.getState().panes.left.entries
    const alphaRef = before[0]

    applyLeftWatchPatch(TEST_ROOT, {
      changed: [{ path: windowsChildPath(TEST_ROOT, 'Bravo'), entry: rootFolder('Bravo') }],
      removed: [],
    })

    const after = usePanesStore.getState().panes.left.entries
    expect(after.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Bravo',
      'Charlie',
      'mango.txt',
      'zebra.txt',
    ])
    // Untouched rows keep their identity (no full-listing re-map/re-sort).
    expect(after[0]).toBe(alphaRef)
  })

  it('patches loaded tree children from accepted directory patches without refetching', () => {
    const listTreeChildren = vi.fn(treeResponder)
    ipc.override('list_tree_children', listTreeChildren)
    setPaneState('left', {
      path: TEST_ROOT,
      entries: [rootFolder('Alpha'), rootFolder('Zulu')],
      focusedEntryId: 'Alpha',
    })
    usePanesStore.setState({
      treeNodes: {
        [TEST_ROOT]: treeNode(TEST_ROOT, {
          children: [windowsChildPath(TEST_ROOT, 'Alpha'), windowsChildPath(TEST_ROOT, 'Zulu')],
          expanded: true,
          loaded: true,
        }),
        [windowsChildPath(TEST_ROOT, 'Alpha')]: treeNode(windowsChildPath(TEST_ROOT, 'Alpha')),
        [windowsChildPath(TEST_ROOT, 'Zulu')]: treeNode(windowsChildPath(TEST_ROOT, 'Zulu')),
      },
    })

    applyLeftWatchPatch(TEST_ROOT, {
      changed: [{ path: windowsChildPath(TEST_ROOT, 'Bravo'), entry: rootFolder('Bravo') }],
      removed: [],
    })

    expect(usePanesStore.getState().treeNodes[TEST_ROOT].children).toEqual([
      windowsChildPath(TEST_ROOT, 'Alpha'),
      windowsChildPath(TEST_ROOT, 'Bravo'),
      windowsChildPath(TEST_ROOT, 'Zulu'),
    ])
    expect(usePanesStore.getState().treeNodes[windowsChildPath(TEST_ROOT, 'Bravo')]).toMatchObject({
      name: 'Bravo',
      parentPath: TEST_ROOT,
      loaded: false,
    })
    expect(listTreeChildren).not.toHaveBeenCalled()
  })

  it('removes deleted tree children and their cached descendants from directory patches', () => {
    setPaneState('left', {
      path: TEST_ROOT,
      entries: [rootFolder('Alpha')],
      focusedEntryId: 'Alpha',
    })
    usePanesStore.setState({
      treeNodes: {
        [TEST_ROOT]: treeNode(TEST_ROOT, {
          children: [windowsChildPath(TEST_ROOT, 'Alpha')],
          expanded: true,
          loaded: true,
        }),
        [windowsChildPath(TEST_ROOT, 'Alpha')]: treeNode(windowsChildPath(TEST_ROOT, 'Alpha'), {
          children: [windowsChildPath(TEST_ROOT, 'Alpha\\Nested')],
          expanded: true,
          loaded: true,
        }),
        [windowsChildPath(TEST_ROOT, 'Alpha\\Nested')]: treeNode(
          windowsChildPath(TEST_ROOT, 'Alpha\\Nested'),
        ),
      },
    })

    applyLeftWatchPatch(TEST_ROOT, {
      changed: [],
      removed: [windowsChildPath(TEST_ROOT, 'Alpha')],
    })

    expect(usePanesStore.getState().treeNodes[TEST_ROOT].children).toEqual([])
    expect(usePanesStore.getState().treeNodes[windowsChildPath(TEST_ROOT, 'Alpha')]).toBeUndefined()
    expect(
      usePanesStore.getState().treeNodes[windowsChildPath(TEST_ROOT, 'Alpha\\Nested')],
    ).toBeUndefined()
  })

  it('keeps the tree cache untouched for file-only directory patches', () => {
    setPaneState('left', { path: TEST_ROOT, entries: [] })
    usePanesStore.setState({
      treeNodes: { [TEST_ROOT]: treeNode(TEST_ROOT, { expanded: true, loaded: true }) },
    })
    const before = usePanesStore.getState().treeNodes

    applyLeftWatchPatch(TEST_ROOT, {
      changed: [{ path: windowsChildPath(TEST_ROOT, 'note.txt'), entry: rootFile('note.txt') }],
      removed: [],
    })

    expect(usePanesStore.getState().treeNodes).toBe(before)
  })

  it('inserts a new file after the folders and among the files', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [rootFolder('Alpha'), rootFile('mango.txt'), rootFile('zebra.txt')],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    applyLeftWatchPatch(TEST_ROOT, {
      changed: [{ path: windowsChildPath(TEST_ROOT, 'nova.txt'), entry: rootFile('nova.txt') }],
      removed: [],
    })

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'mango.txt',
      'nova.txt',
      'zebra.txt',
    ])
  })

  it('applies a rename (remove old + insert new) at the renamed sorted position', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [rootFolder('Alpha'), rootFolder('Charlie'), rootFile('mango.txt')],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    applyLeftWatchPatch(TEST_ROOT, {
      changed: [{ path: windowsChildPath(TEST_ROOT, 'Delta'), entry: rootFolder('Delta') }],
      removed: [windowsChildPath(TEST_ROOT, 'Charlie')],
    })

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Delta',
      'mango.txt',
    ])
  })

  it('drops a changed entry that no longer matches the pane (now hidden)', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [rootFolder('Alpha'), rootFolder('Bravo'), rootFolder('Charlie')],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    applyLeftWatchPatch(TEST_ROOT, {
      changed: [
        {
          path: windowsChildPath(TEST_ROOT, 'Bravo'),
          entry: { ...rootFolder('Bravo'), isHidden: true },
        },
      ],
      removed: [],
    })

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'Alpha',
      'Charlie',
    ])
  })

  it('reorders a same-path modify under a non-name sort key (modified)', async () => {
    ipc.override('list_dir', () => ({
      path: TEST_ROOT,
      entries: [
        { ...rootFile('a.txt'), modifiedAt: '2024-01-03T00:00:00Z' },
        { ...rootFile('b.txt'), modifiedAt: '2024-01-02T00:00:00Z' },
        { ...rootFile('c.txt'), modifiedAt: '2024-01-01T00:00:00Z' },
      ],
    }))
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    // Sort by modified: first click yields descending (newest first).
    await usePanesStore.getState().setSort('left', 'modified')
    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'a.txt',
      'b.txt',
      'c.txt',
    ])

    // c.txt becomes the newest -> it must move to the front.
    applyLeftWatchPatch(TEST_ROOT, {
      changed: [
        {
          path: windowsChildPath(TEST_ROOT, 'c.txt'),
          entry: { ...rootFile('c.txt'), modifiedAt: '2024-01-09T00:00:00Z' },
        },
      ],
      removed: [],
    })

    expect(usePanesStore.getState().panes.left.entries.map((entry) => entry.name)).toEqual([
      'c.txt',
      'a.txt',
      'b.txt',
    ])
  })
})
