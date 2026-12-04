import { beforeEach, describe, expect, it } from 'vitest'
import {
  EMPTY_SELECTION,
  clearSelectionForPane,
  singleEntrySelection,
  useSelectionStore,
} from '@/stores/selection-store'

beforeEach(() => {
  useSelectionStore.getState().reset()
})

describe('selection-store', () => {
  it('describes an empty selection with no anchor or focus', () => {
    expect(EMPTY_SELECTION).toEqual({ anchorId: null, focusedId: null, selectedIds: [] })
  })

  it('selects, anchors and focuses one entry', () => {
    expect(singleEntrySelection('Alpha')).toEqual({
      anchorId: 'Alpha',
      focusedId: 'Alpha',
      selectedIds: ['Alpha'],
    })
  })

  it('stores a whole selection per pane and clears it back to empty', () => {
    const selection = { anchorId: 'Alpha', focusedId: 'Beta', selectedIds: ['Alpha', 'Beta'] }
    useSelectionStore.getState().setSelection('right', selection)
    expect(useSelectionStore.getState().selections.right).toEqual(selection)
    expect(useSelectionStore.getState().selections.left).toEqual(EMPTY_SELECTION)

    useSelectionStore.getState().clearSelectionForPane('right')
    expect(useSelectionStore.getState().selections.right).toEqual(EMPTY_SELECTION)
  })

  it('clears a pane selection through the exported helper', () => {
    useSelectionStore
      .getState()
      .setSelection('left', { selectedIds: ['a', 'b'], anchorId: 'a', focusedId: 'b' })
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual(['a', 'b'])
    clearSelectionForPane('left')
    expect(useSelectionStore.getState().selections.left.selectedIds).toEqual([])
  })
})
