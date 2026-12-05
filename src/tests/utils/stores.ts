import { act } from '@testing-library/react'
import type { StoreApi } from 'zustand'
import type { PaneId } from '@/types/pane'
import type { PaneState } from '@/stores/panes/pane-state'
import { useConfigStore } from '@/stores/config-store'
import { useLayoutStore } from '@/stores/layout-store'
import { usePanesStore } from '@/stores/panes-store'
import { useQueueStore } from '@/stores/queue-store'
import { useSelectionStore } from '@/stores/selection-store'
import { useTabsStore } from '@/stores/tabs-store'
import { useThumbnailStore } from '@/stores/thumbnail-store'
import type { Restore } from './dom-stubs'

export function resetAppStores() {
  useConfigStore.getState().reset()
  useLayoutStore.getState().reset()
  usePanesStore.getState().reset()
  useTabsStore.getState().reset()
  useThumbnailStore.getState().reset()
  useSelectionStore.getState().reset()
  useQueueStore.getState().reset()
}

export function setPaneState(paneId: PaneId, patch: Partial<PaneState>) {
  act(() => {
    usePanesStore.setState((state) => ({
      panes: { ...state.panes, [paneId]: { ...state.panes[paneId], ...patch } },
    }))
  })
}

export function selectEntries(paneId: PaneId, selectedIds: string[]) {
  const focusedId = selectedIds.at(-1) ?? null
  act(() => {
    useSelectionStore
      .getState()
      .setSelection(paneId, { selectedIds: selectedIds, anchorId: focusedId, focusedId: focusedId })
  })
}

export function stubStoreAction<State extends object, Name extends keyof State>(
  store: StoreApi<State>,
  name: Name,
  replacement: State[Name],
): Restore {
  const original = store.getState()[name]
  act(() => {
    store.setState((state) => ({ ...state, [name]: replacement }))
  })
  return () => {
    act(() => {
      store.setState((state) => ({ ...state, [name]: original }))
    })
  }
}
