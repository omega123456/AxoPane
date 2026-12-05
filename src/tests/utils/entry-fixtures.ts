import type { DirectoryEntry } from '@/lib/types/ipc'

const ANY_PATH_SEPARATOR = /[\\/]/

export function entryNameOf(path: string) {
  return path.split(ANY_PATH_SEPARATOR).filter(Boolean).at(-1) ?? path
}

export function directoryEntry(
  path: string,
  overrides: Partial<DirectoryEntry> = {},
): DirectoryEntry {
  return {
    id: path,
    name: entryNameOf(path),
    path: path,
    isDir: true,
    sizeBytes: null,
    itemCount: null,
    typeLabel: 'Folder',
    modifiedAt: null,
    createdAt: null,
    attributes: [],
    isHidden: false,
    isSystem: false,
    ...overrides,
  }
}

export function fileEntry(path: string, overrides: Partial<DirectoryEntry> = {}): DirectoryEntry {
  return directoryEntry(path, { isDir: false, typeLabel: 'File', sizeBytes: 1, ...overrides })
}
