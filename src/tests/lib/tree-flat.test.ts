import {
  buildTreeFlatModel,
  type TreeFlatRow,
  treeRowHeight,
  treeIndentPx,
  TREE_DRIVE_ROW_HEIGHT_PX,
  TREE_HEADER_HEIGHT_PX,
  TREE_INDENT_MAX_DEPTH,
  TREE_ROW_HEIGHT_PX,
} from '@/lib/tree-flat'
import { TRASH_PATH } from '@/lib/trash'
import { treeNode, treeOf } from '@/tests/utils/tree-fixtures'
import { volumeInfo } from '@/tests/utils/volume-fixtures'

const FLOAT_PRECISION_DIGITS = 5
const STANDARD_ROW_COUNT = 2
const CHILD_ROW_INDEX = 2
const TRASH_ROW_INDEX = 3
const FOLDED_TRASH_ROW_INDEX = 4
const INDENT_DEPTH_ZERO_PX = 8
const INDENT_DEPTH_TWO = 2
const INDENT_DEPTH_TWO_PX = 40
const INDENT_MAX_PX = 72
const BEYOND_INDENT_CAP_OFFSET = 5

function rowShapes(rows: TreeFlatRow[]) {
  return rows.map((row) => {
    if (row.kind === 'header') {
      return { kind: row.kind, label: row.label }
    }
    if (row.kind === 'trash') {
      return { kind: row.kind }
    }
    if (row.kind === 'fold-siblings') {
      return { kind: row.kind, parentPath: row.parentPath, count: row.count, depth: row.depth }
    }
    if (row.kind === 'fold-levels') {
      return { kind: row.kind, hiddenPaths: row.hiddenPaths, depth: row.depth }
    }
    return {
      kind: row.kind,
      path: row.path,
      depth: row.depth,
      volume: row.volume,
    }
  })
}

describe('buildTreeFlatModel', () => {
  it('emits a heading per non-empty category, each volume subtree, and trash after the fixed group', () => {
    const volumes = [
      volumeInfo({ mountRoot: 'C:\\', isRemovable: false }),
      volumeInfo({ mountRoot: 'E:\\', isRemovable: true }),
      volumeInfo({ mountRoot: 'Z:\\', isNetwork: true }),
    ]
    const treeNodes = treeOf(
      treeNode('C:\\', { children: ['C:\\aa'], expanded: true }),
      treeNode('C:\\aa', { parentPath: 'C:\\' }),
      treeNode('E:\\'),
      treeNode('Z:\\'),
    )

    const { rows } = buildTreeFlatModel(treeNodes, volumes)

    expect(rowShapes(rows)).toEqual([
      { kind: 'header', label: 'Drives' },
      { kind: 'node', path: 'C:\\', depth: 0, volume: volumes[0] },
      { kind: 'node', path: 'C:\\aa', depth: 1, volume: undefined },
      { kind: 'trash' },
      { kind: 'header', label: 'Removable' },
      { kind: 'node', path: 'E:\\', depth: 0, volume: volumes[1] },
      { kind: 'header', label: 'Network' },
      { kind: 'node', path: 'Z:\\', depth: 0, volume: volumes[2] },
    ])
  })

  it('excludes descendants of collapsed nodes', () => {
    const volumes = [volumeInfo({ mountRoot: 'C:\\' })]
    const treeNodes = treeOf(
      treeNode('C:\\', { children: ['C:\\aa'], expanded: false }),
      treeNode('C:\\aa', { parentPath: 'C:\\', children: ['C:\\aa\\bb'], expanded: true }),
      treeNode('C:\\aa\\bb', { parentPath: 'C:\\aa' }),
    )

    const { rows } = buildTreeFlatModel(treeNodes, volumes)

    expect(rowShapes(rows.filter((row) => row.kind === 'node'))).toEqual([
      { kind: 'node', path: 'C:\\', depth: 0, volume: volumes[0] },
    ])
  })

  it('contributes no rows for a volume whose root node is not yet loaded', () => {
    const volumes = [volumeInfo({ mountRoot: 'C:\\' })]

    const { rows } = buildTreeFlatModel({}, volumes)

    expect(rowShapes(rows)).toEqual([{ kind: 'header', label: 'Drives' }, { kind: 'trash' }])
  })

  it('renders a macOS mount only as its own volume root, not under /Volumes', () => {
    const volumes = [
      volumeInfo({ mountRoot: '/', label: 'Macintosh HD' }),
      volumeInfo({ mountRoot: '/Volumes/Untitled', label: 'Untitled', isRemovable: true }),
    ]
    const treeNodes = treeOf(
      treeNode('/', { children: ['/Volumes'], expanded: true }),
      treeNode('/Volumes', {
        parentPath: '/',
        children: ['/Volumes/AxoPane', '/Volumes/Untitled'],
        expanded: true,
      }),
      treeNode('/Volumes/AxoPane', { parentPath: '/Volumes' }),
      treeNode('/Volumes/Untitled', { parentPath: null }),
    )

    const { rows } = buildTreeFlatModel(treeNodes, volumes)
    const untitledRows = rows.filter(
      (row): row is Extract<TreeFlatRow, { kind: 'node' }> =>
        row.kind === 'node' && row.path === '/Volumes/Untitled',
    )
    const nodeRows = rows
      .filter((row): row is Extract<TreeFlatRow, { kind: 'node' }> => row.kind === 'node')
      .map((row) => ({ path: row.path, depth: row.depth, volume: row.volume }))

    expect(untitledRows.map((row) => ({ path: row.path, depth: row.depth }))).toEqual([
      { path: '/Volumes/Untitled', depth: 0 },
    ])
    expect(nodeRows).toEqual([
      { path: '/', depth: 0, volume: volumes[0] },
      { path: '/Volumes', depth: 1, volume: undefined },
      { path: '/Volumes/AxoPane', depth: 2, volume: undefined },
      { path: '/Volumes/Untitled', depth: 0, volume: volumes[1] },
    ])
  })

  it('keeps a network mount subtree out of the local /Volumes branch', () => {
    const volumes = [
      volumeInfo({ mountRoot: '/', label: 'Macintosh HD' }),
      volumeInfo({ mountRoot: '/Volumes/team', label: 'Team Share', isNetwork: true }),
    ]
    const treeNodes = treeOf(
      treeNode('/', { children: ['/Volumes'], expanded: true }),
      treeNode('/Volumes', { parentPath: '/', children: ['/Volumes/team'], expanded: true }),
      treeNode('/Volumes/team', {
        parentPath: null,
        children: ['/Volumes/team/Project'],
        expanded: true,
      }),
      treeNode('/Volumes/team/Project', { parentPath: '/Volumes/team' }),
    )

    const { rows } = buildTreeFlatModel(treeNodes, volumes)

    expect(rowShapes(rows)).toEqual([
      { kind: 'header', label: 'Drives' },
      { kind: 'node', path: '/', depth: 0, volume: volumes[0] },
      { kind: 'node', path: '/Volumes', depth: 1, volume: undefined },
      { kind: 'trash' },
      { kind: 'header', label: 'Network' },
      { kind: 'node', path: '/Volumes/team', depth: 0, volume: volumes[1] },
      { kind: 'node', path: '/Volumes/team/Project', depth: 1, volume: undefined },
    ])
  })

  it('computes cumulative offsets by row kind, ending with the total height', () => {
    const volumes = [volumeInfo({ mountRoot: 'C:\\' })]
    const treeNodes = treeOf(
      treeNode('C:\\', { children: ['C:\\aa'], expanded: true }),
      treeNode('C:\\aa', { parentPath: 'C:\\' }),
    )

    const { rows, offsets } = buildTreeFlatModel(treeNodes, volumes)

    // drives header, C:\ (a drive with a capacity bar), C:\aa, trash
    const expectedOffsets = rows.reduce<number[]>(
      (accumulator, row) => [
        ...accumulator,
        accumulator[accumulator.length - 1] + treeRowHeight(row),
      ],
      [0],
    )
    expect(offsets).toEqual(expectedOffsets)
    expect(offsets[rows.length]).toBeCloseTo(
      TREE_HEADER_HEIGHT_PX + TREE_DRIVE_ROW_HEIGHT_PX + TREE_ROW_HEIGHT_PX * STANDARD_ROW_COUNT,
      FLOAT_PRECISION_DIGITS,
    )
  })

  it('maps every node path and the trash sentinel to its flat index', () => {
    const volumes = [volumeInfo({ mountRoot: 'C:\\' })]
    const treeNodes = treeOf(
      treeNode('C:\\', { children: ['C:\\aa'], expanded: true }),
      treeNode('C:\\aa', { parentPath: 'C:\\' }),
    )

    const { indexByPath } = buildTreeFlatModel(treeNodes, volumes)

    expect(indexByPath.get('C:\\')).toBe(1)
    expect(indexByPath.get('C:\\aa')).toBe(CHILD_ROW_INDEX)
    expect(indexByPath.get(TRASH_PATH)).toBe(TRASH_ROW_INDEX)
  })

  it('sizes header rows and node/trash rows from their tokens', () => {
    expect(treeRowHeight({ kind: 'header', label: 'Drives', renderKey: 'header-fixed' })).toBe(
      TREE_HEADER_HEIGHT_PX,
    )
    expect(
      treeRowHeight({ kind: 'node', path: 'C:\\', depth: 0, renderKey: 'node-fixed-C:\\-C:\\-0' }),
    ).toBe(TREE_ROW_HEIGHT_PX)
    expect(treeRowHeight({ kind: 'trash', renderKey: 'trash-fixed' })).toBe(TREE_ROW_HEIGHT_PX)
    expect(
      treeRowHeight({
        kind: 'fold-siblings',
        parentPath: 'C:\\',
        count: 3,
        depth: 1,
        renderKey: 'fold-siblings-C:\\',
      }),
    ).toBe(TREE_ROW_HEIGHT_PX)
    expect(
      treeRowHeight({ kind: 'fold-levels', hiddenPaths: [], depth: 3, renderKey: 'fold-levels' }),
    ).toBe(TREE_ROW_HEIGHT_PX)
  })

  it('gives capacity-bar drives their taller row', () => {
    const drive = volumeInfo({ mountRoot: 'C:\\', totalBytes: 100, freeBytes: 40 })
    expect(
      treeRowHeight({ kind: 'node', path: 'C:\\', depth: 0, volume: drive, renderKey: 'n' }),
    ).toBe(TREE_DRIVE_ROW_HEIGHT_PX)
    const network = volumeInfo({
      mountRoot: 'Z:\\',
      totalBytes: 100,
      freeBytes: 40,
      isNetwork: true,
    })
    expect(
      treeRowHeight({ kind: 'node', path: 'Z:\\', depth: 0, volume: network, renderKey: 'z' }),
    ).toBe(TREE_ROW_HEIGHT_PX)
  })

  it('labels fixed volumes Locations on macOS and Drives on Windows', () => {
    const volumes = [volumeInfo({ mountRoot: 'C:\\' })]

    expect(rowShapes(buildTreeFlatModel({}, volumes, { platform: 'macos' }).rows)[0]).toEqual({
      kind: 'header',
      label: 'Locations',
    })
    expect(rowShapes(buildTreeFlatModel({}, volumes, { platform: 'windows' }).rows)[0]).toEqual({
      kind: 'header',
      label: 'Drives',
    })
  })

  it('folds the active path and keeps fold rows out of the path index', () => {
    const volumes = [volumeInfo({ mountRoot: 'C:\\' })]
    const treeNodes = treeOf(
      treeNode('C:\\', { children: ['C:\\aa', 'C:\\bb', 'C:\\cc'], expanded: true }),
      treeNode('C:\\aa', { parentPath: 'C:\\' }),
      treeNode('C:\\bb', { parentPath: 'C:\\' }),
      treeNode('C:\\cc', { parentPath: 'C:\\' }),
    )
    const fold = {
      chain: ['C:\\', 'C:\\bb'],
      revealedSiblings: new Set<string>(),
      showHiddenLevels: false,
    }

    const { rows, indexByPath } = buildTreeFlatModel(treeNodes, volumes, { fold: fold })

    expect(rowShapes(rows)).toEqual([
      { kind: 'header', label: 'Drives' },
      { kind: 'node', path: 'C:\\', depth: 0, volume: volumes[0] },
      { kind: 'node', path: 'C:\\bb', depth: 1, volume: undefined },
      { kind: 'fold-siblings', parentPath: 'C:\\', count: 2, depth: 1 },
      { kind: 'trash' },
    ])
    expect(rows[3].renderKey).toBe('fold-siblings-C:\\')
    expect(indexByPath.has('C:\\aa')).toBe(false)
    expect(indexByPath.get(TRASH_PATH)).toBe(FOLDED_TRASH_ROW_INDEX)
  })

  it('keys a folded run of levels by its volume', () => {
    const volumes = [volumeInfo({ mountRoot: 'C:\\' })]
    const chain = [
      'C:\\',
      'C:\\1',
      'C:\\1\\2',
      'C:\\1\\2\\3',
      'C:\\1\\2\\3\\4',
      'C:\\1\\2\\3\\4\\5',
      'C:\\1\\2\\3\\4\\5\\6',
      'C:\\1\\2\\3\\4\\5\\6\\7',
    ]
    const treeNodes = treeOf(
      ...chain.map((path, index) =>
        treeNode(path, {
          parentPath: chain[index - 1] ?? null,
          children: chain[index + 1] ? [chain[index + 1]] : [],
          expanded: index < chain.length - 1,
        }),
      ),
    )
    const fold = { chain: chain, revealedSiblings: new Set<string>(), showHiddenLevels: false }

    const { rows } = buildTreeFlatModel(treeNodes, volumes, { fold: fold })

    expect(rows.find((row) => row.kind === 'fold-levels')?.renderKey).toBe('fold-levels-C:\\')
  })

  it('stops indenting after the indent cap', () => {
    expect(treeIndentPx(0)).toBe(INDENT_DEPTH_ZERO_PX)
    expect(treeIndentPx(INDENT_DEPTH_TWO)).toBe(INDENT_DEPTH_TWO_PX)
    expect(treeIndentPx(TREE_INDENT_MAX_DEPTH)).toBe(INDENT_MAX_PX)
    expect(treeIndentPx(TREE_INDENT_MAX_DEPTH + BEYOND_INDENT_CAP_OFFSET)).toBe(INDENT_MAX_PX)
  })

  it('keeps virtual row heights on whole CSS pixels', () => {
    expect(Number.isInteger(TREE_ROW_HEIGHT_PX)).toBe(true)
    expect(Number.isInteger(TREE_HEADER_HEIGHT_PX)).toBe(true)
    expect(Number.isInteger(TREE_DRIVE_ROW_HEIGHT_PX)).toBe(true)
  })
})
