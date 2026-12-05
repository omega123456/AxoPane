import {
  HELD_OPEN_DELAY_MS,
  macSearchScenario,
  searchIndexScenario,
  searchScenario,
  type ThemedScenarios,
} from './scenario-builders'
import {
  searchIndexAfterRemovingBuildCache,
  searchIndexExclusions,
  searchIndexInsideExisting,
  searchIndexOff,
  searchIndexUnavailable,
  searchIndexUpdating,
  searchIndexUpToDate,
} from './search-index'
import {
  everythingNotRunning,
  searchBrowseResults,
  searchMacFoldersOnlyNoResults,
  searchMacIndexing,
  searchMacIndexUnavailable,
  searchMacNamesUnavailable,
  searchMacNoResults,
  searchMacPaused,
  searchMacResults,
  searchMacUpdating,
  searchMacUpToDate,
  searchMoreResults,
  searchNameResults,
  searchNoResults,
} from './search'

export const searchScreenshotScenarios = {
  searchRecents: searchScenario({}, 'windows'),
  searchNameResults: searchScenario({ search_query: searchNameResults }, 'windows'),
  searchBrowse: searchScenario({ search_query: searchBrowseResults }, 'windows'),
  searchNoResults: searchScenario({ search_query: searchNoResults }, 'windows'),
  searchEverythingNotRunning: searchScenario(
    { folder_size_index_status: everythingNotRunning },
    'windows',
    { commandErrors: { search_query: { kind: 'notReady' } } },
  ),
  searchIndexEmpty: searchIndexScenario({}, { folder_size_index_status: searchIndexUpToDate }),
  searchIndexValidation: searchIndexScenario(
    { indexExclusions: searchIndexExclusions },
    {
      folder_size_index_status: searchIndexUpToDate,
      add_index_exclusion: searchIndexInsideExisting,
    },
  ),
  searchIndexAfterRemoval: searchIndexScenario(
    { indexExclusions: searchIndexExclusions },
    {
      folder_size_index_status: searchIndexUpdating,
      remove_index_exclusion: searchIndexAfterRemovingBuildCache,
    },
  ),
  searchIndexOff: searchIndexScenario(
    { indexFolders: false, indexFiles: false },
    { folder_size_index_status: searchIndexOff },
  ),
  searchIndexUnavailable: searchIndexScenario(
    {},
    { folder_size_index_status: searchIndexUnavailable },
  ),
  searchMacIndexing: macSearchScenario({
    folder_size_index_status: searchMacIndexing,
    search_query: searchMacResults,
  }),
  searchMacComplete: macSearchScenario({
    folder_size_index_status: searchMacUpToDate,
    search_query: searchMacResults,
  }),
  searchMacUpdating: macSearchScenario({
    folder_size_index_status: searchMacUpdating,
    search_query: searchMacResults,
  }),
  searchMacPaused: macSearchScenario({
    folder_size_index_status: searchMacPaused,
    search_query: searchMacResults,
  }),
  searchMacIndexingNoResults: macSearchScenario({
    folder_size_index_status: searchMacIndexing,
    search_query: searchMacNoResults,
  }),
  searchMacFallbackNoResults: macSearchScenario({
    folder_size_index_status: searchMacNamesUnavailable,
    search_query: searchMacFoldersOnlyNoResults,
  }),
  searchMacUnavailable: macSearchScenario(
    { folder_size_index_status: searchMacIndexUnavailable },
    { commandErrors: { search_query: { kind: 'unavailable' } } },
  ),
  searchLoadingMore: searchScenario({ search_query: searchMoreResults }, 'windows', {
    delaysMs: { search_page: HELD_OPEN_DELAY_MS },
  }),
} satisfies Record<string, ThemedScenarios>
