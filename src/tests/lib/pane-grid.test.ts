import {
  arrowGridMovements,
  columnsForPaneWidth,
  gridKeyMovement,
  entryIndexForPosition,
  moveGridIndex,
  paneGridClassNames,
  paneGridLayout,
  PANE_GRID_GAP,
  visualColumnForIndex,
  visualRowCount,
  visualRowForIndex,
} from '@/lib/pane-grid'
import {
  CELL_MINIMUM_PX,
  GRID_MOVEMENT_EXPECTED,
  GRID_MOVEMENT_INPUT,
  MAX_GRID_COLUMNS,
  NARROW_ICONS_LAYOUT,
  ROW_MAJOR_GEOMETRY,
  ULTRA_WIDE_PANE_PX,
  ULTRA_WIDE_THUMBNAILS_LAYOUT,
} from './pane-grid.expected'

describe('pane grid geometry', () => {
  it('uses exact complete-cell plus gap thresholds through twelve columns', () => {
    for (let columns = 1; columns <= MAX_GRID_COLUMNS; columns += 1) {
      const threshold = columns * CELL_MINIMUM_PX + (columns - 1) * PANE_GRID_GAP
      expect(columnsForPaneWidth(threshold - 1, CELL_MINIMUM_PX)).toBe(columns - 1 || 1)
      expect(columnsForPaneWidth(threshold, CELL_MINIMUM_PX)).toBe(columns)
      expect(paneGridClassNames[columns]).toBe(`grid-cols-${columns}`)
    }
  })

  it('clamps narrow and ultra-wide layouts while retaining the mode geometry', () => {
    expect(paneGridLayout('icons', 0)).toMatchObject(NARROW_ICONS_LAYOUT)
    expect(paneGridLayout('thumbnails', ULTRA_WIDE_PANE_PX)).toMatchObject(
      ULTRA_WIDE_THUMBNAILS_LAYOUT,
    )
  })

  it('maps entries to complete row-major visual positions', () => {
    const {
      entryCount,
      columns,
      expectedRowCount,
      sampleIndex,
      samplePosition,
      outOfBoundsPosition,
    } = ROW_MAJOR_GEOMETRY
    expect(visualRowCount(entryCount, columns)).toBe(expectedRowCount)
    expect(visualRowForIndex(sampleIndex, columns)).toBe(samplePosition.row)
    expect(visualColumnForIndex(sampleIndex, columns)).toBe(samplePosition.column)
    expect(entryIndexForPosition(samplePosition, entryCount, columns)).toBe(sampleIndex)
    expect(entryIndexForPosition(outOfBoundsPosition, entryCount, columns)).toBe(null)
  })

  it('moves through visual geometry while preserving row bounds', () => {
    for (const { movement, expectedIndex } of GRID_MOVEMENT_EXPECTED) {
      expect(moveGridIndex({ ...GRID_MOVEMENT_INPUT, movement: movement })).toBe(expectedIndex)
    }
  })
})

describe('gridKeyMovement', () => {
  const plainKey = (key: string) => ({ key: key, ctrlKey: false, metaKey: false })

  it('maps navigation keys to grid movements', () => {
    expect(gridKeyMovement(plainKey('ArrowLeft'))).toBe('left')
    expect(gridKeyMovement(plainKey('ArrowDown'))).toBe('down')
    expect(gridKeyMovement(plainKey('Home'))).toBe('home')
    expect(gridKeyMovement(plainKey('End'))).toBe('end')
    expect(gridKeyMovement(plainKey('PageUp'))).toBe('pageUp')
    expect(gridKeyMovement(plainKey('PageDown'))).toBe('pageDown')
    expect(gridKeyMovement(plainKey('a'))).toBeUndefined()
  })

  it('jumps to the first and last entry with Ctrl or Cmd', () => {
    expect(gridKeyMovement({ key: 'Home', ctrlKey: true, metaKey: false })).toBe('first')
    expect(gridKeyMovement({ key: 'End', ctrlKey: false, metaKey: true })).toBe('last')
    expect(gridKeyMovement({ key: 'ArrowUp', ctrlKey: true, metaKey: false })).toBe('up')
  })

  it('shares the arrow movements with the pane keyboard handler', () => {
    expect(arrowGridMovements).toEqual({
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ArrowUp: 'up',
      ArrowDown: 'down',
    })
  })
})
