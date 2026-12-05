import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ColumnConfig } from '@/lib/types/ipc'
import {
  COLUMN_WIDTH_MAX,
  defaultColumns,
  defaultColumnWidths,
  defaultLayout,
  hydratedLayout,
  TREE_WIDTH_MIN,
  withColumnWidth,
  withToggledColumn,
  useLayoutStore,
} from '@/stores/layout-store'

const REORDERED_PREFIX_COUNT = 3
const CUSTOM_TREE_WIDTH_PX = 320
const CUSTOM_PANE_SPLIT = 0.35
const CUSTOM_TYPE_COLUMN_WIDTH_PX = 188

describe('hydratedLayout', () => {
  it('clamps sizes and fills in missing columns', () => {
    const hydrated = hydratedLayout({ ...defaultLayout, treeWidthPx: 1 }, [
      { key: 'size', visible: false },
    ])
    expect(hydrated.treeWidthPx).toBe(TREE_WIDTH_MIN)
    expect(hydrated.columns[0]).toEqual({ key: 'size', visible: false })
    expect(hydrated.columns.map((column) => column.key).sort()).toEqual(
      defaultColumns.map((column) => column.key).sort(),
    )
  })
})

describe('withColumnWidth', () => {
  it('sets one clamped column width and keeps the others', () => {
    const next = withColumnWidth(
      { columnWidths: defaultColumnWidths },
      { key: 'name', width: COLUMN_WIDTH_MAX + 1 },
    )
    expect(next.columnWidths.name).toBe(COLUMN_WIDTH_MAX)
    expect(next.columnWidths.size).toBe(defaultColumnWidths.size)
  })
})

describe('withToggledColumn', () => {
  it('flips the visibility of only the named column', () => {
    const next = withToggledColumn({ columns: defaultColumns }, 'created')
    expect(next.columns.find((column) => column.key === 'created')?.visible).toBe(true)
    expect(next.columns.find((column) => column.key === 'name')?.visible).toBe(true)
  })
})

describe('layout-store', () => {
  beforeEach(() => {
    useLayoutStore.getState().reset()
  })

  it('toggles details visibility and resets', () => {
    useLayoutStore.getState().setDetailsVisible(false)
    expect(useLayoutStore.getState().detailsVisible).toBe(false)
    useLayoutStore.getState().setDetailsVisible(true)
    expect(useLayoutStore.getState().detailsVisible).toBe(true)
    useLayoutStore.getState().reset()
    expect(useLayoutStore.getState().detailsVisible).toBe(false)
  })

  it('preserves a user-defined column order through setColumns and hydrate', () => {
    const reordered: ColumnConfig[] = [
      { key: 'modified', visible: true },
      { key: 'name', visible: true },
      { key: 'size', visible: false },
    ]

    useLayoutStore.getState().setColumns(reordered)
    const afterSet = useLayoutStore.getState().columns
    expect(afterSet.slice(0, REORDERED_PREFIX_COUNT).map((column) => column.key)).toEqual([
      'modified',
      'name',
      'size',
    ])
    // Missing schema columns are appended, not dropped.
    expect(afterSet.map((column) => column.key).sort()).toEqual(
      ['created', 'items', 'modified', 'name', 'size', 'type'].sort(),
    )
    expect(afterSet.find((column) => column.key === 'size')?.visible).toBe(false)

    useLayoutStore.getState().reset()
    useLayoutStore.getState().hydrate(useLayoutStore.getState(), reordered)
    expect(
      useLayoutStore
        .getState()
        .columns.slice(0, REORDERED_PREFIX_COUNT)
        .map((column) => column.key),
    ).toEqual(['modified', 'name', 'size'])
  })

  it('moves a column to a new position', () => {
    useLayoutStore.getState().reset()
    useLayoutStore.getState().moveColumn('name', 'type')
    const keys = useLayoutStore.getState().columns.map((column) => column.key)
    expect(keys.indexOf('name')).toBeGreaterThan(keys.indexOf('items'))
  })

  it('ignores duplicate and unknown saved columns while preserving defaults for missing columns', () => {
    useLayoutStore.getState().setColumns([
      { key: 'size', visible: false },
      { key: 'size', visible: true },
      { key: 'created', visible: true },
      { key: 'not-a-column' as never, visible: true },
    ])

    expect(useLayoutStore.getState().columns).toEqual([
      { key: 'size', visible: false },
      { key: 'created', visible: true },
      { key: 'name', visible: true },
      { key: 'items', visible: true },
      { key: 'type', visible: true },
      { key: 'modified', visible: true },
    ])
  })

  it('keeps column order unchanged when asked to move a missing column or onto itself', () => {
    const before = useLayoutStore.getState().columns

    useLayoutStore.getState().moveColumn('name', 'name')
    expect(useLayoutStore.getState().columns).toBe(before)

    useLayoutStore.getState().moveColumn('not-a-column' as never, 'type')
    expect(useLayoutStore.getState().columns).toBe(before)
  })

  it('updates scalar layout preferences and toggles individual columns', () => {
    const setProperty = vi.spyOn(document.documentElement.style, 'setProperty')
    // Provide the app root so applyZoom exercises its height-compensation path
    // (the zoomed root is counter-scaled so 100vh content never scrolls the page).
    const appRoot = document.createElement('div')
    appRoot.id = 'root'
    document.body.appendChild(appRoot)
    useLayoutStore.getState().setTreeWidthPx(CUSTOM_TREE_WIDTH_PX)
    useLayoutStore.getState().setPaneSplit(CUSTOM_PANE_SPLIT)
    useLayoutStore.getState().setDefaultPaneMode('single')
    useLayoutStore.getState().setDefaultViewMode('thumbnails')
    useLayoutStore.getState().setRestoreSession(false)
    useLayoutStore.getState().setZoom('125')
    useLayoutStore.getState().setColumnWidth('type', CUSTOM_TYPE_COLUMN_WIDTH_PX)
    useLayoutStore.getState().toggleColumn('created')

    expect(useLayoutStore.getState()).toMatchObject({
      treeWidthPx: 320,
      favouritesHeightPx: 112,
      paneSplit: 0.35,
      columnWidths: expect.objectContaining({ type: 188 }),
      defaultPaneMode: 'single',
      defaultViewMode: 'thumbnails',
      restoreSession: false,
      zoom: '125',
    })
    expect(setProperty).toHaveBeenCalledWith('zoom', '1.25')
    expect(document.documentElement.style.height).toBe('80vh')
    expect(appRoot.style.height).toBe('100%')
    appRoot.remove()
    setProperty.mockRestore()
    expect(useLayoutStore.getState().columns.find((column) => column.key === 'created')).toEqual({
      key: 'created',
      visible: true,
    })
  })

  it('defaults, hydrates, and validates the default tab view', () => {
    expect(useLayoutStore.getState().defaultViewMode).toBe('details')
    useLayoutStore
      .getState()
      .hydrate(
        { ...useLayoutStore.getState(), defaultViewMode: 'icons' },
        useLayoutStore.getState().columns,
      )
    expect(useLayoutStore.getState().defaultViewMode).toBe('icons')

    useLayoutStore
      .getState()
      .hydrate(
        { ...useLayoutStore.getState(), defaultViewMode: 'unknown' as never },
        useLayoutStore.getState().columns,
      )
    expect(useLayoutStore.getState().defaultViewMode).toBe('details')
  })
})
