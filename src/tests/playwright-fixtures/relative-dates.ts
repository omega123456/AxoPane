import type { DirectoryEntry, ListDirResponse } from '@/lib/types/ipc'
import { fileEntry } from '@/tests/utils/entry-fixtures'
import { OMEGA_HOME, windowsChildPath } from '@/tests/utils/fixture-constants'

export const RELATIVE_DATES_NOW = '2026-06-30T15:00:00Z'

const FILE_SIZE_BYTES = 4096

type DatedFileSpec = {
  name: string
  typeLabel: string
  modifiedAt: string
}

function file(spec: DatedFileSpec): DirectoryEntry {
  return fileEntry(windowsChildPath(OMEGA_HOME, spec.name), {
    id: spec.name,
    sizeBytes: FILE_SIZE_BYTES,
    typeLabel: spec.typeLabel,
    modifiedAt: spec.modifiedAt,
    createdAt: '2026-06-01T09:00:00Z',
  })
}

const BEYOND_RELATIVE_CUTOFF = '2026-06-10T10:15:00Z'
const ONE_DAY_AGO = '2026-06-29T13:00:00Z'
const THREE_HOURS_AGO = '2026-06-30T12:00:00Z'
const FIFTEEN_MINUTES_AGO = '2026-06-30T14:45:00Z'
const LAST_FRIDAY = '2026-06-26T14:00:00Z'

export const relativeDatesListDir: ListDirResponse = {
  path: 'C:\\Users\\Omega',
  entries: [
    file({ name: 'archive.pdf', typeLabel: 'PDF file', modifiedAt: BEYOND_RELATIVE_CUTOFF }),
    file({ name: 'backup.zip', typeLabel: 'ZIP archive', modifiedAt: ONE_DAY_AGO }),
    file({ name: 'build.log', typeLabel: 'LOG file', modifiedAt: THREE_HOURS_AGO }),
    file({ name: 'draft.txt', typeLabel: 'TXT file', modifiedAt: FIFTEEN_MINUTES_AGO }),
    file({ name: 'friday-notes.md', typeLabel: 'Markdown file', modifiedAt: LAST_FRIDAY }),
  ],
}
