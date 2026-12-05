import type { FolderSizeIndexStatus, SearchHit, SearchPage } from '@/lib/types/ipc'
import { EVERYTHING_INDEX_READY, macIndexStatus } from '@/tests/utils/index-status-fixtures'

/**
 * Search everywhere screenshot payloads: one page per palette state. Paths
 * are made-up examples; ranges are UTF-16 offsets into the name and parent.
 */
type HitSpec = {
  parentPath: string
  name: string
  isDir: boolean
  modifiedAt: string
  nameRanges: [number, number][]
  parentRanges?: [number, number][]
}

function hit(spec: HitSpec): SearchHit {
  const separator = spec.parentPath.startsWith('/') ? '/' : '\\'
  return {
    path: `${spec.parentPath}${separator}${spec.name}`,
    name: spec.name,
    parentPath: spec.parentPath,
    isDir: spec.isDir,
    modifiedAt: spec.modifiedAt,
    nameRanges: spec.nameRanges,
    parentRanges: spec.parentRanges ?? [],
  }
}

const everything = { backend: 'everything', foldersOnly: false } as const

function windowsPage(items: SearchHit[], total = items.length): SearchPage {
  return {
    queryId: 1,
    offset: 0,
    total: total,
    truncated: false,
    items: items,
    capabilities: everything,
  }
}

/** `report`: a name search across drives. */
export const searchNameResults = windowsPage([
  hit({
    parentPath: 'D:\\Work\\Finance',
    name: 'Reports',
    isDir: true,
    modifiedAt: '2025-11-04T08:02:00Z',
    nameRanges: [[0, 6]],
  }),
  hit({
    parentPath: 'C:\\Users\\alex\\Documents\\Finance',
    name: 'Q3 report.docx',
    isDir: false,
    modifiedAt: '2025-11-03T16:40:00Z',
    nameRanges: [[3, 9]],
  }),
  hit({
    parentPath: 'C:\\Users\\alex\\Downloads',
    name: 'report-2025-10.pdf',
    isDir: false,
    modifiedAt: '2025-11-02T10:15:00Z',
    nameRanges: [[0, 6]],
  }),
  hit({
    parentPath: '\\\\nas\\team\\Finance',
    name: 'Annual Reports',
    isDir: true,
    modifiedAt: '2025-10-28T09:00:00Z',
    nameRanges: [[7, 13]],
  }),
  hit({
    parentPath: 'C:\\dev\\axopane\\src\\lib\\queue',
    name: 'report.ts',
    isDir: false,
    modifiedAt: '2025-10-27T14:22:00Z',
    nameRanges: [[0, 6]],
  }),
  hit({
    parentPath: 'C:\\Users\\alex\\Documents\\Finance\\2025',
    name: 'expense-report.xlsx',
    isDir: false,
    modifiedAt: '2025-10-19T11:05:00Z',
    nameRanges: [[8, 14]],
  }),
])

/** `alex/`: the children of every folder matching `alex`. */
export const searchBrowseResults = windowsPage([
  hit({
    parentPath: 'C:\\Users\\alex',
    name: 'Desktop',
    isDir: true,
    modifiedAt: '2025-11-05T07:30:00Z',
    nameRanges: [],
    parentRanges: [[9, 13]],
  }),
  hit({
    parentPath: 'C:\\Users\\alex',
    name: 'Documents',
    isDir: true,
    modifiedAt: '2025-11-05T07:12:00Z',
    nameRanges: [],
    parentRanges: [[9, 13]],
  }),
  hit({
    parentPath: 'C:\\Users\\alex',
    name: 'Invoices',
    isDir: true,
    modifiedAt: '2025-11-01T12:00:00Z',
    nameRanges: [],
    parentRanges: [[9, 13]],
  }),
  hit({
    parentPath: 'D:\\Libraries\\alex',
    name: 'invoice.pdf',
    isDir: false,
    modifiedAt: '2025-10-30T15:45:00Z',
    nameRanges: [],
    parentRanges: [[13, 17]],
  }),
  hit({
    parentPath: 'C:\\Users\\alexios',
    name: 'Desktop',
    isDir: true,
    modifiedAt: '2025-10-20T09:10:00Z',
    nameRanges: [],
    parentRanges: [[9, 13]],
  }),
  hit({
    parentPath: '\\\\nas\\home\\alex.k',
    name: 'Invoices 2025',
    isDir: true,
    modifiedAt: '2025-10-15T08:00:00Z',
    nameRanges: [],
    parentRanges: [[11, 15]],
  }),
])

export const searchNoResults = windowsPage([])

/** Six of sixty, so the loading row shows at the end of the list. */
export const searchMoreResults = windowsPage(
  Array.from({ length: 6 }, (_, index) =>
    hit({
      parentPath: 'D:\\Work\\Clients\\Northwind\\Invoices\\2025',
      name: `invoice-${1000 + index}.pdf`,
      isDir: false,
      modifiedAt: `2025-10-${String(20 - index).padStart(2, '0')}T09:00:00Z`,
      nameRanges: [[0, 7]],
    }),
  ),
  60,
)

const macFilesAndFolders = { backend: 'macIndex', foldersOnly: false } as const
const macFoldersOnly = { backend: 'macIndex', foldersOnly: true } as const

function macPage(items: SearchHit[], capabilities: SearchPage['capabilities']): SearchPage {
  return {
    queryId: 1,
    offset: 0,
    total: items.length,
    truncated: false,
    items: items,
    capabilities: capabilities,
  }
}

/** `photo` on a Mac: files and folders from the file-name index. */
export const searchMacResults = macPage(
  [
    hit({
      parentPath: '/Users/alex/Desktop',
      name: 'photo-exports',
      isDir: true,
      modifiedAt: '2025-11-04T18:20:00Z',
      nameRanges: [[0, 5]],
    }),
    hit({
      parentPath: '/Users/alex/Pictures/2025',
      name: 'photo-0412.heic',
      isDir: false,
      modifiedAt: '2025-11-03T09:12:00Z',
      nameRanges: [[0, 5]],
    }),
    hit({
      parentPath: '/Users/alex/Documents/Hobbies',
      name: 'Photography',
      isDir: true,
      modifiedAt: '2025-11-01T10:00:00Z',
      nameRanges: [[0, 5]],
    }),
    hit({
      parentPath: '/Users/alex/Pictures',
      name: 'Photo Booth Library',
      isDir: true,
      modifiedAt: '2025-10-22T13:30:00Z',
      nameRanges: [[0, 5]],
    }),
    hit({
      parentPath: '/Users/alex/Documents',
      name: 'photo-release.pdf',
      isDir: false,
      modifiedAt: '2025-10-14T16:05:00Z',
      nameRanges: [[0, 5]],
    }),
    hit({
      parentPath: '/Users/alex/Projects/site/public',
      name: 'photos',
      isDir: true,
      modifiedAt: '2025-10-09T17:45:00Z',
      nameRanges: [[0, 5]],
    }),
  ],
  macFilesAndFolders,
)

export const searchMacNoResults = macPage([], macFilesAndFolders)

export const searchMacFoldersOnlyNoResults = macPage([], macFoldersOnly)

export const searchMacIndexing: FolderSizeIndexStatus = macIndexStatus({
  state: 'indexing',
  itemsScanned: 1_204_388,
})

export const searchMacUpToDate: FolderSizeIndexStatus = macIndexStatus()

export const searchMacUpdating: FolderSizeIndexStatus = macIndexStatus({ state: 'updating' })

export const searchMacPaused: FolderSizeIndexStatus = macIndexStatus({
  state: 'paused',
  pauseReason: 'lowPowerMode',
})

/** File names could not be read, so the palette falls back to folders. */
export const searchMacNamesUnavailable: FolderSizeIndexStatus = macIndexStatus({
  fileNamesAvailable: false,
})

/** The FSEvents stream failed to start. */
export const searchMacIndexUnavailable: FolderSizeIndexStatus = macIndexStatus({
  isAvailable: false,
  state: 'unavailable',
  fileNamesAvailable: false,
})

export const everythingNotRunning: FolderSizeIndexStatus = {
  ...EVERYTHING_INDEX_READY,
  isAvailable: false,
  state: 'notReady',
}

export const searchFavourites = ['C:\\Users\\alex\\Desktop', 'C:\\Users\\alex\\Downloads']

export const searchRecentFolders = [
  'C:\\dev\\axopane\\src',
  'D:\\Photos\\2025',
  'C:\\Users\\alex\\Documents\\Finance',
]
