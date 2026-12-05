import type { FolderSizeIndexStatus } from '@/lib/types/ipc'

export const EVERYTHING_INDEX_READY: FolderSizeIndexStatus = {
  backend: 'everything',
  isAvailable: true,
  state: 'upToDate',
  fileNamesAvailable: false,
}

export const EVERYTHING_INDEX_UNAVAILABLE: FolderSizeIndexStatus = {
  backend: 'everything',
  isAvailable: false,
  state: 'unavailable',
  fileNamesAvailable: false,
}

export function macIndexStatus(
  overrides: Partial<FolderSizeIndexStatus> = {},
): FolderSizeIndexStatus {
  return {
    backend: 'macIndex',
    isAvailable: true,
    state: 'upToDate',
    fileNamesAvailable: true,
    ...overrides,
  }
}
