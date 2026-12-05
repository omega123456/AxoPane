import type {
  AddIndexExclusionResponse,
  FolderSizeIndexStatus,
  FolderSizeIndexStorage,
  IndexExclusionsResponse,
  PickIndexExclusionsResponse,
} from '@/lib/types/ipc'
import { macIndexStatus } from '@/tests/utils/index-status-fixtures'

const BUILD_CACHE = '/Users/alex/Projects/app/build-cache'
const NODE_MODULES = '/Users/alex/Projects/web/node_modules'

export const searchIndexExclusions = [BUILD_CACHE, NODE_MODULES]

export const searchIndexTypedInsideExisting = `${NODE_MODULES}/react`

export const searchIndexUpToDate: FolderSizeIndexStatus = macIndexStatus()

export const searchIndexUpdating: FolderSizeIndexStatus = macIndexStatus({ state: 'updating' })

export const searchIndexUnavailable: FolderSizeIndexStatus = macIndexStatus({
  isAvailable: false,
  state: 'unavailable',
  fileNamesAvailable: false,
})

export const searchIndexOff: FolderSizeIndexStatus = macIndexStatus({
  isAvailable: false,
  state: 'off',
  fileNamesAvailable: false,
})

export const searchIndexTogglesOn = { indexFolders: true, indexFiles: true }

export const searchIndexInsideExisting: AddIndexExclusionResponse = {
  exclusions: searchIndexExclusions,
  outcomes: [
    { path: searchIndexTypedInsideExisting, outcome: 'insideExisting', detail: NODE_MODULES },
  ],
}

export const searchIndexAfterRemovingBuildCache: IndexExclusionsResponse = {
  exclusions: [NODE_MODULES],
}

const noPickedFolders: PickIndexExclusionsResponse = { paths: [] }

export const searchIndexStorage: FolderSizeIndexStorage = {
  directory: '/Users/alex/Library/Caches/com.axopane.app',
  sizeBytes: 78_643_200,
  folderCount: 658_631,
  fileCount: 4_193_422,
}

export const searchIndexCommandFixtures = {
  add_index_exclusion: { exclusions: [], outcomes: [] } satisfies AddIndexExclusionResponse,
  remove_index_exclusion: { exclusions: [] } satisfies IndexExclusionsResponse,
  pick_index_exclusions: noPickedFolders,
  retry_folder_size_index: undefined,
  rebuild_folder_size_index: undefined,
  folder_size_index_storage: searchIndexStorage,
}
