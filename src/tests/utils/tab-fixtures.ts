import type { SessionTab } from '@/lib/types/ipc'

export type TabInput = Pick<SessionTab, 'path' | 'sortKey' | 'sortDirection' | 'filter'>

export function tabInput(path: string, overrides: Partial<TabInput> = {}): TabInput {
  return { path: path, sortKey: 'name', sortDirection: 'asc', filter: '', ...overrides }
}

export function sessionTab(path: string, overrides: Partial<SessionTab> = {}): SessionTab {
  return { ...tabInput(path), locked: false, ...overrides }
}
