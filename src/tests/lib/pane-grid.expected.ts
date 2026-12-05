export const MAX_GRID_COLUMNS = 12
export const CELL_MINIMUM_PX = 208
export const ULTRA_WIDE_PANE_PX = 100_000

export const NARROW_ICONS_LAYOUT = { columns: 1, cellMinimum: 208, rowPitch: 60 }
export const ULTRA_WIDE_THUMBNAILS_LAYOUT = { columns: 12, cellMinimum: 208, rowPitch: 204 }

export const ROW_MAJOR_GEOMETRY = {
  entryCount: 25,
  columns: 4,
  expectedRowCount: 7,
  sampleIndex: 10,
  samplePosition: { row: 2, column: 2 },
  outOfBoundsPosition: { row: 6, column: 1 },
}

export const GRID_MOVEMENT_INPUT = { index: 6, entryCount: 10, columns: 4, visibleRows: 2 }

export const GRID_MOVEMENT_EXPECTED = [
  { movement: 'left', expectedIndex: 5 },
  { movement: 'right', expectedIndex: 7 },
  { movement: 'up', expectedIndex: 2 },
  { movement: 'down', expectedIndex: 9 },
  { movement: 'home', expectedIndex: 4 },
  { movement: 'end', expectedIndex: 7 },
  { movement: 'first', expectedIndex: 0 },
  { movement: 'last', expectedIndex: 9 },
  { movement: 'pageUp', expectedIndex: 2 },
  { movement: 'pageDown', expectedIndex: 9 },
] as const
