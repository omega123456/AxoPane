import type { DirectoryEntry, ListDirResponse } from '@/lib/types/ipc'
import { fileEntry } from '@/tests/utils/entry-fixtures'
import { OMEGA_HOME, windowsChildPath } from '@/tests/utils/fixture-constants'

// The relative-dates screenshot pins the clock to this instant (see the spec),
// so each entry's `modifiedAt` lands in a known recency tier and renders a
// deterministic, colour-coded phrase.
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

/**
 * One entry per relative state so the screenshot captures recent (green),
 * today (blue), yesterday (amber), the new weekday phrasing, and an aged item
 * that falls back to the absolute format (default tone).
 *
 * Rust is the sort authority for `list_dir` (natural-lexical by name) and the
 * frontend no longer re-sorts a non-size-sorted response, so entries are
 * listed in that same pre-sorted order.
 */
export const relativeDatesListDir: ListDirResponse = {
  path: 'C:\\Users\\Omega',
  entries: [
    file({ name: 'archive.pdf', typeLabel: 'PDF file', modifiedAt: '2026-06-10T10:15:00Z' }), // beyond cutoff → absolute
    file({ name: 'backup.zip', typeLabel: 'ZIP archive', modifiedAt: '2026-06-29T13:00:00Z' }), // 1 day ago
    file({ name: 'build.log', typeLabel: 'LOG file', modifiedAt: '2026-06-30T12:00:00Z' }), // 3 hours ago
    file({ name: 'draft.txt', typeLabel: 'TXT file', modifiedAt: '2026-06-30T14:45:00Z' }), // 15 minutes ago
    file({
      name: 'friday-notes.md',
      typeLabel: 'Markdown file',
      modifiedAt: '2026-06-26T14:00:00Z',
    }), // on Friday
  ],
}
