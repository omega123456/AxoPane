import type { PaneId } from '@/types/pane'
import {
  createPane,
  defaultPanesData,
  type PaneState,
  type PanesData,
} from '@/stores/panes/pane-state'

export function paneWith(paneId: PaneId, overrides: Partial<PaneState> = {}): PaneState {
  return { ...createPane(paneId, `${paneId} pane`), ...overrides }
}

export function panesData(overrides: Partial<PanesData> = {}): PanesData {
  return { ...defaultPanesData(), ...overrides }
}

export function panesDataWithLeft(left: Partial<PaneState>, overrides: Partial<PanesData> = {}) {
  const base = panesData(overrides)
  return { ...base, panes: { ...base.panes, left: paneWith('left', left) } }
}
