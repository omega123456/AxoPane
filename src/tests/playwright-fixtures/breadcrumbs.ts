import type { DirectoryEntry, ListDirResponse, SessionState } from '@/lib/types/ipc'
import { directoryEntry } from '@/tests/utils/entry-fixtures'
import { windowsChildPath } from '@/tests/utils/fixture-constants'

const BREADCRUMB_FOLDER_PATH = 'C:\\Atlas\\Bravo\\Charlie\\Delta\\Echo\\Foxtrot'
const FOLDER_ITEM_COUNT = 4

function folder(name: string): DirectoryEntry {
  return directoryEntry(windowsChildPath(BREADCRUMB_FOLDER_PATH, name), {
    id: name,
    itemCount: FOLDER_ITEM_COUNT,
    modifiedAt: '2026-06-24T10:15:00Z',
    createdAt: '2026-06-12T10:15:00Z',
  })
}

export const deepBreadcrumbSession: SessionState = {
  activePane: 'left',
  leftPath: 'C:\\Atlas\\Bravo\\Charlie\\Delta\\Echo\\Foxtrot',
  rightPath: 'C:\\Atlas\\Bravo\\Charlie\\Delta\\Echo\\Foxtrot',
}

export const deepBreadcrumbListDir: ListDirResponse = {
  path: 'C:\\Atlas\\Bravo\\Charlie\\Delta\\Echo\\Foxtrot',
  entries: [folder('Archives'), folder('Builds'), folder('Designs')],
}
