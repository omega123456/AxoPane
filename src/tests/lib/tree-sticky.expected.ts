export const TWO_LEVELS = 2
export const SIX_LEVELS = 6
export const TEN_LEVELS = 10
export const FOLD_HEAD_COUNT = 3
export const FOLD_TAIL_START = 7
export const FOLD_PREVIEW_ROW_COUNT = 5
export const COLLAPSED_VISIBLE_COUNT = 5
export const NEAREST_STICKY_FOLDERS = 3

export const EXPANDED_DEPTH_FIRST_ROWS = [
  { kind: 'node', path: 'C:\\', depth: 0 },
  { kind: 'node', path: 'C:\\aa', depth: 1 },
  { kind: 'node', path: 'C:\\aa\\bb', depth: 2 },
  { kind: 'node', path: 'C:\\cc', depth: 1 },
]

export const FOLDED_TWO_LEVEL_ROWS = [
  { kind: 'node', path: 'C:\\', depth: 0 },
  { kind: 'node', path: 'C:\\p1', depth: 1 },
  { kind: 'node', path: 'C:\\p1\\p2', depth: 2 },
  { kind: 'fold-siblings', parentPath: 'C:\\p1', count: 2, depth: 2 },
  { kind: 'fold-siblings', parentPath: 'C:\\', count: 2, depth: 1 },
]

export const REVEALED_ROOT_TWO_LEVEL_ROWS = [
  { kind: 'node', path: 'C:\\', depth: 0 },
  { kind: 'node', path: 'C:\\a', depth: 1 },
  { kind: 'node', path: 'C:\\p1', depth: 1 },
  { kind: 'node', path: 'C:\\p1\\p2', depth: 2 },
  { kind: 'fold-siblings', parentPath: 'C:\\p1', count: 2, depth: 2 },
  { kind: 'node', path: 'C:\\z', depth: 1 },
]

export function deepFoldPrefixRows(chain: string[]) {
  return [
    { kind: 'node', path: chain[0], depth: 0 },
    { kind: 'node', path: chain[1], depth: 1 },
    { kind: 'node', path: chain[2], depth: 2 },
    { kind: 'fold-levels', hiddenPaths: chain.slice(3, 7), depth: 3 },
    { kind: 'node', path: chain[7], depth: 7 },
  ]
}

export function deepFoldHiddenRow(chain: string[]) {
  return {
    kind: 'fold-levels',
    hiddenPaths: chain.slice(3, 7),
    depth: 3,
  }
}
