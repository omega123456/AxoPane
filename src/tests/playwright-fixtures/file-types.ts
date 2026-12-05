import type { DirectoryEntry, ListDirResponse } from '@/lib/types/ipc'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import { OMEGA_HOME, windowsChildPath } from '@/tests/utils/fixture-constants'

const ENTRY_DATES = {
  modifiedAt: '2026-06-22T10:15:00Z',
  createdAt: '2026-06-10T10:15:00Z',
} satisfies Partial<DirectoryEntry>

const FILE_SIZE_BYTES = 4096
const FOLDER_ITEM_COUNT = 7

/** Wider than the Type column so a row's cell has to clip rather than bleed. */
export const longTypeLabel = 'Unrecognised proprietary archive container'

function file(name: string, typeLabel: string): DirectoryEntry {
  return fileEntry(windowsChildPath(OMEGA_HOME, name), {
    ...ENTRY_DATES,
    id: name,
    sizeBytes: FILE_SIZE_BYTES,
    typeLabel: typeLabel,
  })
}

function folder(name: string): DirectoryEntry {
  return directoryEntry(windowsChildPath(OMEGA_HOME, name), {
    ...ENTRY_DATES,
    id: name,
    itemCount: FOLDER_ITEM_COUNT,
  })
}

function symlinkedFolder(name: string): DirectoryEntry {
  return {
    ...folder(name),
    attributes: ['symlink'],
  }
}

/**
 * One entry per icon category (plus a special and an ordinary folder) so the
 * screenshot exercises every glyph + token color in a single pane.
 *
 * Rust is the sort authority for `list_dir` (directories first, then
 * natural-lexical by name), and the frontend no longer re-sorts a
 * non-size-sorted response — so this fixture lists entries in that same
 * pre-sorted order.
 */
export const fileTypesListDir: ListDirResponse = {
  path: 'C:\\Users\\Omega',
  entries: [
    folder('Downloads'),
    symlinkedFolder('LinkedFolder'),
    folder('Projects'),
    file('app.ts', 'TS file'),
    file('bundle.zip', 'ZIP archive'),
    file('clip.mp4', 'MP4 file'),
    file('data.sqlite', 'SQLite database'),
    file('disk.iso', 'Disc image'),
    file('index.html', 'HTML file'),
    file('installer.exe', 'Application'),
    file('mystery.qwzzz', longTypeLabel),
    file('notes.txt', 'TXT file'),
    file('photo.png', 'PNG file'),
    file('regular.ttf', 'Font file'),
    file('report.pdf', 'PDF file'),
    file('settings.json', 'JSON file'),
    file('song.mp3', 'MP3 file'),
  ],
}
