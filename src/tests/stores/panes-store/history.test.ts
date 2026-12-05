import { beforeEach, describe, expect, it } from 'vitest'
import { usePanesStore } from '@/stores/panes-store'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { resetPanesStoreTest } from './panes-store-helpers'

const ROOT_SCROLL_OFFSET_PX = 120
const CHILD_SCROLL_OFFSET_PX = 240

describe('panes-store history', () => {
  beforeEach(() => {
    resetPanesStoreTest()
  })

  it('records history and steps back and forward', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'child'))
    expect(usePanesStore.getState().panes.left.history).toEqual([
      TEST_ROOT,
      windowsChildPath(TEST_ROOT, 'child'),
    ])
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(1)

    await usePanesStore.getState().goBack('left')
    expect(usePanesStore.getState().panes.left.path).toBe(TEST_ROOT)
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)

    await usePanesStore.getState().goForward('left')
    expect(usePanesStore.getState().panes.left.path).toBe(windowsChildPath(TEST_ROOT, 'child'))
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(1)
  })

  it('keeps scroll offsets for history navigation but clears fresh targets', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    usePanesStore.getState().setScrollPosition('left', TEST_ROOT, ROOT_SCROLL_OFFSET_PX)
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'child'))
    usePanesStore
      .getState()
      .setScrollPosition('left', windowsChildPath(TEST_ROOT, 'child'), CHILD_SCROLL_OFFSET_PX)

    await usePanesStore.getState().goBack('left')
    expect(usePanesStore.getState().panes.left.scrollPositions[TEST_ROOT]).toBe(
      ROOT_SCROLL_OFFSET_PX,
    )

    await usePanesStore.getState().goForward('left')
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(usePanesStore.getState().panes.left.scrollPositions[TEST_ROOT]).toBeUndefined()
  })

  it('treats back at the start and forward at the end as no-ops', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)

    await usePanesStore.getState().goBack('left')
    expect(usePanesStore.getState().panes.left.path).toBe(TEST_ROOT)
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)

    await usePanesStore.getState().goForward('left')
    expect(usePanesStore.getState().panes.left.path).toBe(TEST_ROOT)
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)
  })

  it('truncates forward history when navigating after going back', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'child'))
    await usePanesStore.getState().goBack('left')
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'other'))

    expect(usePanesStore.getState().panes.left.history).toEqual([
      TEST_ROOT,
      windowsChildPath(TEST_ROOT, 'other'),
    ])
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(1)
  })

  it('does not grow history when navigating to the current path', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    expect(usePanesStore.getState().panes.left.history).toEqual([TEST_ROOT])
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)
  })

  it('resets pane history when a new tab is opened', async () => {
    await usePanesStore.getState().navigatePane('left', TEST_ROOT)
    await usePanesStore.getState().navigatePane('left', windowsChildPath(TEST_ROOT, 'child'))
    await usePanesStore.getState().openTabFromPath('left', windowsChildPath(TEST_ROOT, 'Alpha'))

    expect(usePanesStore.getState().panes.left.history).toEqual([
      windowsChildPath(TEST_ROOT, 'Alpha'),
    ])
    expect(usePanesStore.getState().panes.left.historyIndex).toBe(0)

    await usePanesStore.getState().goBack('left')
    expect(usePanesStore.getState().panes.left.path).toBe(windowsChildPath(TEST_ROOT, 'Alpha'))
  })
})
