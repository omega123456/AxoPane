import { beforeEach, describe, expect, it } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { usePanesStore } from '@/stores/panes-store'
import type { ListTreeChildrenRequest, ListTreeChildrenResponse } from '@/lib/types/ipc'
import { TEST_ROOT } from '@/tests/utils/fixture-constants'
import { EVERYTHING_INDEX_UNAVAILABLE } from '@/tests/utils/index-status-fixtures'
import { volumeInfo } from '@/tests/utils/volume-fixtures'
import {
  initializeBothPanesAt,
  overrideTreeChildren,
  resetPanesStoreTest,
  treeNode,
} from './panes-store-helpers'

describe('panes-store folder tree', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('builds tree children and tolerates listing failures', async () => {
    await usePanesStore.getState().ensureTreeChildren(TEST_ROOT)
    expect(usePanesStore.getState().treeNodes[TEST_ROOT].loaded).toBe(true)

    await usePanesStore.getState().ensureTreeChildren('C:\\fail')
    expect(usePanesStore.getState().treeNodes['C:\\fail'].loaded).toBe(true)
    expect(usePanesStore.getState().treeNodes['C:\\fail'].children).toEqual([])

    await usePanesStore.getState().toggleTreeNode(TEST_ROOT)
    expect(usePanesStore.getState().treeNodes[TEST_ROOT].expanded).toBe(false)
  })

  it('corrects a stale path-derived node name once the real parent listing arrives', async () => {
    // Simulates a node created before its parent was ever listed (e.g. a pane
    // navigating straight to it), which previously stuck with its raw path as
    // the display name forever since the merge below never refreshed it.
    usePanesStore.setState((state) => ({
      treeNodes: {
        ...state.treeNodes,
        'C:\\Users\\Omega\\Downloads': treeNode('C:\\Users\\Omega\\Downloads', {
          name: 'C:\\Users\\Omega\\Downloads',
          parentPath: null,
        }),
      },
    }))

    ipc.override(
      'list_tree_children',
      (): ListTreeChildrenResponse => ({
        path: 'C:\\Users\\Omega',
        children: [
          { name: 'Downloads', path: 'C:\\Users\\Omega\\Downloads', expandability: 'nonEmpty' },
        ],
      }),
    )
    await usePanesStore.getState().ensureTreeChildren('C:\\Users\\Omega')

    expect(usePanesStore.getState().treeNodes['C:\\Users\\Omega\\Downloads']).toMatchObject({
      name: 'Downloads',
      parentPath: 'C:\\Users\\Omega',
    })
  })

  it('names a newly expanded leaf from its path when its parent has not been listed yet', async () => {
    await usePanesStore.getState().toggleTreeNode('C:\\Users\\Omega\\Downloads')
    expect(usePanesStore.getState().treeNodes['C:\\Users\\Omega\\Downloads'].name).toBe('Downloads')
  })

  it('reveals the active path by expanding its ancestor chain down to the leaf', async () => {
    initializeBothPanesAt('C:\\', [volumeInfo()])

    overrideTreeChildren({
      'C:\\': 'C:\\Users',
      'C:\\Users': 'C:\\Users\\Omega',
    })

    await usePanesStore.getState().revealPath('C:\\Users\\Omega')

    const nodes = usePanesStore.getState().treeNodes
    expect(nodes['C:\\'].expanded).toBe(true)
    expect(nodes['C:\\Users'].expanded).toBe(true)
    // The leaf is rendered but not force-expanded.
    expect(nodes['C:\\Users\\Omega']).toBeDefined()
  })

  it('reveals macOS network mount paths from the deepest mounted volume root', async () => {
    initializeBothPanesAt('/', [
      volumeInfo({ mountRoot: '/', label: 'Macintosh HD' }),
      volumeInfo({ mountRoot: '/Volumes/team', label: 'Team Share', isNetwork: true }),
    ])

    const listedPaths: string[] = []
    ipc.override(
      'list_tree_children',
      (payload: ListTreeChildrenRequest): ListTreeChildrenResponse => {
        listedPaths.push(payload.path)
        return {
          path: payload.path,
          children:
            payload.path === '/Volumes/team'
              ? [{ name: 'Project', path: '/Volumes/team/Project', expandability: 'empty' }]
              : [],
        }
      },
    )

    await usePanesStore.getState().revealPath('/Volumes/team/Project')

    const nodes = usePanesStore.getState().treeNodes
    expect(listedPaths).toEqual(['/Volumes/team'])
    expect(nodes['/'].expanded).toBe(false)
    expect(nodes['/Volumes']).toBeUndefined()
    expect(nodes['/Volumes/team'].parentPath).toBeNull()
    expect(nodes['/Volumes/team'].expanded).toBe(true)
    expect(nodes['/Volumes/team/Project']).toMatchObject({
      parentPath: '/Volumes/team',
      expanded: false,
    })
  })

  it('keeps mounted volume roots detached when listing their /Volumes parent', async () => {
    initializeBothPanesAt('/', [
      volumeInfo({ mountRoot: '/', label: 'Macintosh HD' }),
      volumeInfo({ mountRoot: '/Volumes/team', label: 'Team Share', isNetwork: true }),
    ])

    ipc.override(
      'list_tree_children',
      (payload: ListTreeChildrenRequest): ListTreeChildrenResponse => ({
        path: payload.path,
        children:
          payload.path === '/Volumes'
            ? [
                { name: 'team', path: '/Volumes/team', expandability: 'nonEmpty' },
                { name: 'local', path: '/Volumes/local', expandability: 'empty' },
              ]
            : [],
      }),
    )

    await usePanesStore.getState().ensureTreeChildren('/Volumes')

    const nodes = usePanesStore.getState().treeNodes
    expect(nodes['/Volumes'].children).toEqual(['/Volumes/team', '/Volumes/local'])
    expect(nodes['/Volumes/team']).toMatchObject({
      name: 'Team Share',
      parentPath: null,
    })
    expect(nodes['/Volumes/local']).toMatchObject({
      name: 'local',
      parentPath: '/Volumes',
    })
  })

  it('collapses unrelated branches when revealing a different path', async () => {
    initializeBothPanesAt('C:\\', [volumeInfo()])

    // Seed an expanded, unrelated branch that should collapse on reveal.
    usePanesStore.setState((state) => ({
      treeNodes: {
        ...state.treeNodes,
        'C:\\Other': treeNode('C:\\Other', { expanded: true, loaded: true }),
      },
    }))

    overrideTreeChildren({
      'C:\\': 'C:\\Users',
      'C:\\Users': 'C:\\Users\\Omega',
    })

    await usePanesStore.getState().revealPath('C:\\Users\\Omega')

    const nodes = usePanesStore.getState().treeNodes
    expect(nodes['C:\\Users'].expanded).toBe(true)
    expect(nodes['C:\\Other'].expanded).toBe(false)
  })

  it('keeps tree fold reveals for the revealed path and resets them on navigation', async () => {
    initializeBothPanesAt('C:\\', [volumeInfo()])
    overrideTreeChildren({})

    await usePanesStore.getState().revealPath('C:\\Users')
    const store = usePanesStore.getState()
    store.revealTreeSiblings('C:\\')
    store.revealTreeSiblings('C:\\')
    store.revealTreeHiddenLevels()
    expect(usePanesStore.getState().treeFold).toMatchObject({
      revealedSiblings: ['C:\\'],
      showHiddenLevels: true,
    })

    await usePanesStore.getState().revealPath('C:\\Users')
    expect(usePanesStore.getState().treeFold.revealedSiblings).toEqual(['C:\\'])

    await usePanesStore.getState().revealPath('C:\\Windows')
    expect(usePanesStore.getState().treeFold).toMatchObject({
      revealedSiblings: [],
      showHiddenLevels: false,
    })
  })

  it('ignores reveal for empty or out-of-volume paths', async () => {
    initializeBothPanesAt('C:\\', [volumeInfo()])

    await usePanesStore.getState().revealPath(null)
    await usePanesStore.getState().revealPath('D:\\outside')
    expect(usePanesStore.getState().treeNodes['D:\\outside']).toBeUndefined()
  })

  it('sorts tree roots by drive letter, formats labels, and keeps tree state in sync with volume changes', () => {
    usePanesStore.getState().initialize({
      session: {
        activePane: 'left',
        leftPath: TEST_ROOT,
        rightPath: 'D:\\work',
      },
      showHiddenFiles: false,
      folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
      volumes: [
        volumeInfo({ mountRoot: '\\\\nas\\media', label: 'Media Share', isNetwork: true }),
        volumeInfo({ mountRoot: 'Z:\\', label: 'Share', isNetwork: true }),
        volumeInfo(),
        volumeInfo({ mountRoot: 'D:\\', label: '' }),
      ],
    })

    expect(usePanesStore.getState().treeRoots).toEqual(['\\\\nas\\media', 'C:\\', 'D:\\', 'Z:\\'])
    expect(usePanesStore.getState().treeNodes['C:\\'].name).toBe('Windows (C:)')
    expect(usePanesStore.getState().treeNodes['D:\\'].name).toBe('D:')
    expect(usePanesStore.getState().treeNodes['Z:\\'].name).toBe('Share (Z:)')
    expect(usePanesStore.getState().treeNodes['\\\\nas\\media'].name).toBe('Media Share')

    usePanesStore.setState((state) => ({
      treeNodes: {
        ...state.treeNodes,
        'C:\\': {
          ...state.treeNodes['C:\\'],
          expanded: true,
          loaded: true,
          children: [TEST_ROOT],
        },
        [TEST_ROOT]: treeNode(TEST_ROOT),
      },
    }))

    usePanesStore
      .getState()
      .setVolumes([
        volumeInfo({ mountRoot: 'Y:\\', label: 'Archive', isNetwork: true }),
        volumeInfo(),
      ])

    expect(usePanesStore.getState().treeRoots).toEqual(['C:\\', 'Y:\\'])
    expect(usePanesStore.getState().treeNodes['C:\\'].expanded).toBe(true)
    expect(usePanesStore.getState().treeNodes[TEST_ROOT]).toBeDefined()
    expect(usePanesStore.getState().treeNodes['Y:\\'].name).toBe('Archive (Y:)')
    expect(usePanesStore.getState().treeNodes['D:\\']).toBeUndefined()
  })
})
