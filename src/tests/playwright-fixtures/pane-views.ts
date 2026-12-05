import type {
  DirectoryEntry,
  ListDirResponse,
  RequestThumbnailsRequest,
  SessionState,
  ThumbnailResultEvent,
} from '@/lib/types/ipc'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import { windowsChildPath } from '@/tests/utils/fixture-constants'

const root = 'C:\\Users\\Omega\\Visual fixtures'

const ENTRY_DATES = {
  modifiedAt: '2026-07-12T09:30:00Z',
  createdAt: '2026-07-01T09:30:00Z',
} satisfies Partial<DirectoryEntry>

const FOLDER_ITEM_COUNT = 8
const DEFAULT_FILE_SIZE_BYTES = 4_096

type FileSpec = {
  id: string
  name: string
  typeLabel: string
  sizeBytes?: number
}

function folder(id: string, name: string): DirectoryEntry {
  return directoryEntry(windowsChildPath(root, name), {
    ...ENTRY_DATES,
    id: id,
    itemCount: FOLDER_ITEM_COUNT,
  })
}

function file(spec: FileSpec): DirectoryEntry {
  return fileEntry(windowsChildPath(root, spec.name), {
    ...ENTRY_DATES,
    id: spec.id,
    typeLabel: spec.typeLabel,
    sizeBytes: spec.sizeBytes ?? DEFAULT_FILE_SIZE_BYTES,
  })
}

/** A compact, stable listing that deliberately exercises graphical-only states. */
export const paneViewListDir: ListDirResponse = {
  path: root,
  entries: [
    folder('assets', 'Assets'),
    folder('designs', 'Design references'),
    file({
      id: 'wide-photo',
      name: 'A very long photograph filename that truncates in a narrow icon tile.png',
      typeLabel: 'PNG file',
      sizeBytes: 49_152,
    }),
    file({ id: 'preview', name: 'Mountain preview.png', typeLabel: 'PNG file', sizeBytes: 65_536 }),
    file({
      id: 'fallback',
      name: 'Unsupported artwork.psd',
      typeLabel: 'PSD file',
      sizeBytes: 131_072,
    }),
    file({
      id: 'failure',
      name: 'Unreadable scan.tiff',
      typeLabel: 'TIFF file',
      sizeBytes: 98_304,
    }),
    {
      ...file({ id: 'hidden', name: 'Hidden reference.txt', typeLabel: 'TXT file' }),
      isHidden: true,
      attributes: ['hidden'],
    },
  ],
}

export const iconsSession: SessionState = {
  activePane: 'left',
  leftPath: root,
  rightPath: 'D:\\projects',
  left: {
    activeTabIndex: 0,
    tabs: [
      { path: root, sortKey: 'name', sortDirection: 'asc', filter: '', viewMode: 'icons' },
      {
        path: 'C:\\Users\\Omega',
        sortKey: 'name',
        sortDirection: 'asc',
        filter: '',
        viewMode: 'details',
      },
    ],
  },
}

export const thumbnailsSession: SessionState = {
  ...iconsSession,
  left: {
    activeTabIndex: 0,
    tabs: [
      { path: root, sortKey: 'name', sortDirection: 'asc', filter: '', viewMode: 'thumbnails' },
    ],
  },
}

export type ThumbnailFixture = {
  outcomes: Record<string, { state: ThumbnailResultEvent['state']; dataUrl: string | null }>
}

// A tiny valid transparent PNG. It keeps preview rendering deterministic without
// asking the host operating system for native artwork.
const transparentPreview =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Jv0YAAAAASUVORK5CYII='

export const thumbnailFixture: ThumbnailFixture = {
  outcomes: {
    'Mountain preview.png': { state: 'ready', dataUrl: transparentPreview },
    'A very long photograph filename that truncates in a narrow icon tile.png': {
      state: 'ready',
      dataUrl: transparentPreview,
    },
    'Unsupported artwork.psd': { state: 'unavailable', dataUrl: null },
    'Unreadable scan.tiff': { state: 'failed', dataUrl: null },
  },
}

/** Build contextual results from fixture-owned data; the router only transports them. */
export function resolveThumbnailFixtureBatch(
  request: RequestThumbnailsRequest,
  fixture: ThumbnailFixture,
): ThumbnailResultEvent[] {
  return request.candidates.map((candidate) => {
    const outcome = fixture.outcomes[candidate.path.split('\\').at(-1) ?? '']
    return {
      paneId: request.paneId,
      tabId: request.tabId,
      path: request.path,
      generation: request.generation,
      fingerprintPath: candidate.path,
      modifiedUnixSeconds: candidate.modifiedUnixSeconds,
      sizeBytes: candidate.sizeBytes,
      state: outcome?.state ?? 'unavailable',
      quality: outcome?.state === 'ready' ? 'high' : null,
      dataUrl: outcome?.dataUrl ?? null,
    }
  })
}
