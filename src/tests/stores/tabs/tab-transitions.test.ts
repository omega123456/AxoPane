import { describe, expect, it } from 'vitest'
import { requireDefined } from '@/tests/utils/assertions'
import type { PaneId } from '@/types/pane'
import {
  clampIndex,
  planTabMove,
  withActiveTab,
  withAddedTab,
  withClonedTab,
  withClosedTab,
  withHydratedPane,
  withMovedTabs,
  withPatchedActiveTab,
  withTabLocked,
  type TabPanes,
  type TabState,
} from '@/stores/tabs/tab-transitions'

function tab(id: string, overrides: Partial<TabState> = {}): TabState {
  return {
    id: id,
    path: `/${id}`,
    sortKey: 'name',
    sortDirection: 'asc',
    filter: '',
    viewMode: 'details',
    locked: false,
    ...overrides,
  }
}

function panes(leftIds: string[], activeTabIndex = 0, rightIds = ['r1']): TabPanes {
  return {
    left: {
      activeTabIndex: activeTabIndex,
      tabs: leftIds.map((id) => tab(id)),
      previouslyActiveTabIds: [],
    },
    right: { activeTabIndex: 0, tabs: rightIds.map((id) => tab(id)), previouslyActiveTabIds: [] },
  }
}

const newId = () => 'new-id'
const OVERFLOW_INDEX = 5
const THREE_TABS = 3
const LAST_OF_THREE_INDEX = 2

function activateTab(state: TabPanes, paneId: PaneId, tabId: string): TabPanes {
  return requireDefined(withActiveTab(state, paneId, tabId), `activated tab "${tabId}"`)
}

function closeTab(state: TabPanes, paneId: PaneId, tabId: string): TabPanes {
  return requireDefined(withClosedTab(state, paneId, tabId), `closed tab "${tabId}"`)
}

function cloneTab(state: TabPanes, paneId: PaneId, spec: { tabId: string; cloneId: string }) {
  return requireDefined(withClonedTab(state, paneId, spec), `cloned tab "${spec.tabId}"`)
}

describe('tab-transitions', () => {
  it('clamps indexes into the tab range', () => {
    expect(clampIndex(OVERFLOW_INDEX, 0)).toBe(0)
    expect(clampIndex(OVERFLOW_INDEX, THREE_TABS)).toBe(LAST_OF_THREE_INDEX)
    expect(clampIndex(-1, THREE_TABS)).toBe(0)
  })

  it('reorders within a pane, following the active tab', () => {
    const move = planTabMove(
      panes(['a', 'b', 'c'], 0),
      { sourcePaneId: 'left', tabId: 'a', destinationPaneId: 'left', destinationIndex: 3 },
      newId,
    )
    expect(move?.result).toEqual({ kind: 'reorder', paneId: 'left', tabId: 'a' })
    expect(move?.panes.left?.tabs.map((item) => item.id)).toEqual(['b', 'c', 'a'])
    expect(move?.panes.left?.activeTabIndex).toBe(LAST_OF_THREE_INDEX)
  })

  it('rejects no-op, out-of-range and unknown moves', () => {
    const state = panes(['a', 'b'])
    const request = {
      sourcePaneId: 'left' as const,
      tabId: 'a',
      destinationPaneId: 'left' as const,
    }
    expect(planTabMove(state, { ...request, destinationIndex: 0 }, newId)).toBeNull()
    expect(planTabMove(state, { ...request, destinationIndex: 9 }, newId)).toBeNull()
    expect(planTabMove(state, { ...request, destinationIndex: 0.5 }, newId)).toBeNull()
    expect(planTabMove(state, { ...request, tabId: 'zz', destinationIndex: 1 }, newId)).toBeNull()
  })

  it('transfers between panes with a fresh id, never emptying the source', () => {
    const state = panes(['a', 'b'], 1)
    const move = requireDefined(
      planTabMove(
        state,
        { sourcePaneId: 'left', tabId: 'b', destinationPaneId: 'right', destinationIndex: 1 },
        newId,
      ),
      'planned cross-pane tab transfer',
    )
    expect(move.result).toEqual({
      kind: 'transfer',
      sourcePaneId: 'left',
      destinationPaneId: 'right',
      sourceActiveChanged: true,
      destinationTabId: 'new-id',
    })
    const moved = withMovedTabs(state, move)
    expect(moved.left).toEqual({ activeTabIndex: 0, tabs: [tab('a')], previouslyActiveTabIds: [] })
    expect(moved.right.tabs.map((item) => item.id)).toEqual(['r1', 'new-id'])
    expect(moved.right.activeTabIndex).toBe(1)
    const inactive = planTabMove(
      panes(['a', 'b'], 1),
      { sourcePaneId: 'left', tabId: 'a', destinationPaneId: 'right', destinationIndex: 0 },
      newId,
    )
    expect(inactive?.panes.left?.activeTabIndex).toBe(0)
    expect(
      planTabMove(
        panes(['a']),
        { sourcePaneId: 'left', tabId: 'a', destinationPaneId: 'right', destinationIndex: 0 },
        newId,
      ),
    ).toBeNull()
  })

  it('hydrates a pane, falling back when it has no tabs', () => {
    const fallback = [tab('fallback')]
    expect(
      withHydratedPane(panes(['a']), 'left', {
        pane: { activeTabIndex: 4, tabs: [tab('x'), tab('y')] },
        fallbackTabs: () => fallback,
      }).left.activeTabIndex,
    ).toBe(1)
    expect(
      withHydratedPane(panes(['a']), 'left', {
        pane: { activeTabIndex: 0, tabs: [] },
        fallbackTabs: () => fallback,
      }).left.tabs,
    ).toBe(fallback)
  })

  it('adds a tab, activating it unless told not to', () => {
    expect(
      withAddedTab(panes(['a']), 'left', { tab: tab('b'), activate: true }).left.activeTabIndex,
    ).toBe(1)
    expect(
      withAddedTab(panes(['a']), 'left', { tab: tab('b'), activate: false }).left.activeTabIndex,
    ).toBe(0)
  })

  it('closes tabs, shifting the active index and refusing locked or last tabs', () => {
    expect(
      withClosedTab(panes(['a', 'b', 'c'], LAST_OF_THREE_INDEX), 'left', 'a')?.left.activeTabIndex,
    ).toBe(1)
    expect(
      withClosedTab(panes(['a', 'b', 'c'], LAST_OF_THREE_INDEX), 'left', 'c')?.left.activeTabIndex,
    ).toBe(1)
    expect(withClosedTab(panes(['a', 'b', 'c'], 0), 'left', 'c')?.left.activeTabIndex).toBe(0)
    expect(withClosedTab(panes(['a']), 'left', 'a')).toBeNull()
    expect(withClosedTab(panes(['a', 'b']), 'left', 'zz')).toBeNull()
    const locked = withTabLocked(panes(['a', 'b']), 'left', { tabId: 'a', locked: true })
    expect(locked.left.tabs[0].locked).toBe(true)
    expect(withClosedTab(locked, 'left', 'a')).toBeNull()
  })

  it('returns to the previously active tab when the active tab closes', () => {
    const visitedCThenA = activateTab(
      activateTab(panes(['a', 'b', 'c', 'd'], 1), 'left', 'c'),
      'left',
      'a',
    )
    const afterClosingA = closeTab(visitedCThenA, 'left', 'a')
    expect(afterClosingA.left.tabs[afterClosingA.left.activeTabIndex].id).toBe('c')
    const afterClosingC = closeTab(afterClosingA, 'left', 'c')
    expect(afterClosingC.left.tabs[afterClosingC.left.activeTabIndex].id).toBe('b')
    const afterClosingB = closeTab(afterClosingC, 'left', 'b')
    expect(afterClosingB.left.tabs[afterClosingB.left.activeTabIndex].id).toBe('d')
  })

  it('forgets closed tabs from the activation history', () => {
    const visitedBThenC = activateTab(
      activateTab(panes(['a', 'b', 'c'], 0), 'left', 'b'),
      'left',
      'c',
    )
    const withoutB = closeTab(visitedBThenC, 'left', 'b')
    expect(withoutB.left.previouslyActiveTabIds).toEqual(['a'])
    const afterClosingC = closeTab(withoutB, 'left', 'c')
    expect(afterClosingC.left.tabs[afterClosingC.left.activeTabIndex].id).toBe('a')
  })

  it('returns to the tab active before a newly added tab when it closes', () => {
    const opened = withAddedTab(panes(['a', 'b', 'c'], 0), 'left', {
      tab: tab('d'),
      activate: true,
    })
    const afterClosingD = closeTab(opened, 'left', 'd')
    expect(afterClosingD.left.tabs[afterClosingD.left.activeTabIndex].id).toBe('a')
    const background = withAddedTab(panes(['a', 'b'], 1), 'left', {
      tab: tab('c'),
      activate: false,
    })
    expect(background.left.previouslyActiveTabIds).toEqual([])
  })

  it('returns the source pane to its previously active tab when the active tab moves away', () => {
    const visitedC = activateTab(panes(['a', 'b', 'c'], 0), 'left', 'c')
    const move = requireDefined(
      planTabMove(
        visitedC,
        { sourcePaneId: 'left', tabId: 'c', destinationPaneId: 'right', destinationIndex: 0 },
        newId,
      ),
      'planned tab move',
    )
    const moved = withMovedTabs(visitedC, move)
    expect(moved.left.tabs[moved.left.activeTabIndex].id).toBe('a')
    expect(moved.right.previouslyActiveTabIds).toEqual(['r1'])
  })

  it('clones a tab next to the original, unlocked and active', () => {
    const state = withTabLocked(panes(['a', 'b', 'c'], LAST_OF_THREE_INDEX), 'left', {
      tabId: 'a',
      locked: true,
    })
    const cloned = cloneTab(state, 'left', { tabId: 'a', cloneId: 'a-clone' })
    expect(cloned.left.tabs.map((item) => item.id)).toEqual(['a', 'a-clone', 'b', 'c'])
    expect(cloned.left.tabs[1]).toEqual({ ...tab('a'), id: 'a-clone', locked: false })
    expect(cloned.left.activeTabIndex).toBe(1)
    const afterClosingClone = closeTab(cloned, 'left', 'a-clone')
    expect(afterClosingClone.left.tabs[afterClosingClone.left.activeTabIndex].id).toBe('c')
    expect(withClonedTab(state, 'left', { tabId: 'zz', cloneId: 'zz-clone' })).toBeNull()
  })

  it('activates and patches the active tab', () => {
    expect(withActiveTab(panes(['a', 'b']), 'left', 'b')?.left.activeTabIndex).toBe(1)
    expect(withActiveTab(panes(['a', 'b']), 'left', 'a')).toBeNull()
    expect(withActiveTab(panes(['a', 'b']), 'left', 'zz')).toBeNull()
    const patched = withPatchedActiveTab(panes(['a', 'b'], 1), 'left', { filter: 'x' })
    expect(patched.left.tabs.map((item) => item.filter)).toEqual(['', 'x'])
  })
})
