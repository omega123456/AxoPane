import type { PlatformOs } from '@/lib/keymap'
import type {
  AppConfig,
  IpcCommandMap,
  IpcEventMap,
  ListDirResponse,
  SessionState,
} from '@/lib/types/ipc'
import { TRASH_PATH } from '@/lib/trash'
import { contextMenuFixtures } from './context-menu'
import { deepBreadcrumbListDir, deepBreadcrumbSession } from './breadcrumbs'
import {
  conflictQueueSnapshot,
  deletingQueueProgressEvents,
  deletingQueueSnapshot,
  emptyQueueSnapshot,
  expandedQueueProgressEvents,
  expandedQueueSeedSnapshot,
  expandedQueueSnapshot,
  longPathQueueSnapshot,
  manyPendingQueueSnapshot,
} from './queue'
import { fileTypesListDir } from './file-types'
import { itemsSortPendingListDir, itemsSortPendingSession } from './item-counts'
import { relativeDatesListDir } from './relative-dates'
import { fixtures } from '@/tests/fixtures'
import { OMEGA_HOME, PROJECTS_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { sessionTab } from '@/tests/utils/tab-fixtures'
import {
  capacityLevelVolumes,
  ejectRefused,
  everythingAvailable,
  everythingUnavailable,
} from './states'
import {
  searchIndexAfterRemovingBuildCache,
  searchIndexExclusions,
  searchIndexInsideExisting,
  searchIndexOff,
  searchIndexTogglesOn,
  searchIndexUnavailable,
  searchIndexUpdating,
  searchIndexUpToDate,
} from './search-index'
import {
  everythingNotRunning,
  searchBrowseResults,
  searchFavourites,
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
  searchRecentFolders,
} from './search'
import {
  deepTreeChildrenByPath,
  deepTreeListDir,
  deepTreeSession,
  stickyTreeChildrenByPath,
  stickyTreeListDir,
  stickyTreeSession,
} from './tree'
import type { TreeChildrenByPath } from './tree-states'
import {
  iconsSession,
  paneViewListDir,
  thumbnailFixture,
  thumbnailsSession,
  type ThumbnailFixture,
} from './pane-views'

type CommandMap = Partial<{
  [CommandName in keyof IpcCommandMap]: IpcCommandMap[CommandName]['response']
}>

/** A message (thrown as an `Error`) or a typed rejection thrown as-is. */
type ErrorMap = Partial<Record<keyof IpcCommandMap, string | { kind: string }>>
type DelayMap = Partial<Record<keyof IpcCommandMap, number>>
type EventMap = Partial<{
  [EventName in keyof IpcEventMap]: IpcEventMap[EventName][]
}>

export type PlaywrightScenario = {
  commands?: CommandMap
  commandErrors?: ErrorMap
  delaysMs?: DelayMap
  events?: EventMap
  treeChildrenByPath?: TreeChildrenByPath
  thumbnailFixture?: ThumbnailFixture
  // Forces the app's platform detection for this scenario regardless of the
  // host OS the Playwright run happens on. The native shell-extension menu
  // section only exists on Windows, so the native-menu scenarios pin
  // `'windows'` to stay deterministic on macOS CI/dev machines too.
  platform?: PlatformOs
}

type ThemeName = 'light' | 'dark'

type ThemedScenarios = Record<ThemeName, PlaywrightScenario>

type ScenarioExtras = Omit<PlaywrightScenario, 'commands'>

type ThemedScenarioSpec = {
  base: ScenarioExtras
  commands: CommandMap
  config: Partial<AppConfig>
}

const BREADCRUMB_PANE_SPLIT = 0.18
const ACCESS_DENIED_MESSAGE = 'Access is denied.'
const DIRECTORY_TIMEOUT_MESSAGE = 'Directory refresh failed: device timeout.'
const OMEGA_DOCUMENTS_PATH = windowsChildPath(OMEGA_HOME, 'Documents')
const OMEGA_MEDIA_PATH = windowsChildPath(OMEGA_HOME, 'Media')
const FAVOURITES_FIXTURE = [OMEGA_DOCUMENTS_PATH, PROJECTS_ROOT, 'E:\\']
const COLLAPSED_FAVOURITES_COUNT = 3
const LOADING_DELAY_MS = 1_500
const ITEMS_SORT_PENDING_DELAY_MS = 5_000
const HELD_OPEN_DELAY_MS = 30_000

declare global {
  interface Window {
    __PLAYWRIGHT_IPC_SCENARIO__?: PlaywrightScenario
  }
}

const rootSession: SessionState = {
  activePane: 'left',
  leftPath: 'C:\\',
  rightPath: PROJECTS_ROOT,
}

const lightConfig: AppConfig = { ...fixtures.load_config, theme: 'light' }

const darkConfig: AppConfig = { ...fixtures.load_config, theme: 'dark' }

const THEME_CONFIGS: Record<ThemeName, AppConfig> = { light: lightConfig, dark: darkConfig }

// Only Name + Modified are shown so the colour-coded relative dates are not
// pushed off-screen by the dual-pane split.
const RELATIVE_DATES_CONFIG: Partial<AppConfig> = {
  relativeDates: true,
  columns: [
    { key: 'name', visible: true },
    { key: 'size', visible: false },
    { key: 'items', visible: false },
    { key: 'type', visible: false },
    { key: 'modified', visible: true },
    { key: 'created', visible: false },
  ],
}

const emptyRootListDir: ListDirResponse = {
  path: 'C:\\',
  entries: [],
}

const trashSession: SessionState = {
  activePane: 'left',
  leftPath: TRASH_PATH,
  rightPath: PROJECTS_ROOT,
}

// A left pane with several tabs whose locations exercise every LocationIcon
// branch: an active folder tab plus inactive fixed / removable / network roots.
const multiTabSession: SessionState = {
  activePane: 'left',
  leftPath: OMEGA_HOME,
  rightPath: PROJECTS_ROOT,
  left: {
    activeTabIndex: 0,
    tabs: [
      sessionTab(OMEGA_HOME, { locked: true }),
      sessionTab('C:\\'),
      sessionTab('E:\\'),
      sessionTab('Z:\\'),
    ],
  },
}

const tabDragSession: SessionState = {
  activePane: 'left',
  leftPath: OMEGA_HOME,
  rightPath: PROJECTS_ROOT,
  left: {
    activeTabIndex: 0,
    tabs: [
      sessionTab(OMEGA_HOME),
      sessionTab('C:\\Archive', { locked: true }),
      sessionTab('C:\\Media'),
    ],
  },
  right: {
    activeTabIndex: 0,
    tabs: [sessionTab(PROJECTS_ROOT), sessionTab('D:\\review')],
  },
}

const invalidTabDragSession: SessionState = {
  ...tabDragSession,
  left: {
    activeTabIndex: 0,
    tabs: [sessionTab(OMEGA_HOME, { locked: true })],
  },
}

/**
 * A lower-bound total, a denied folder, and a refresh that keeps the last
 * value while the toolbar's catch-up spinner shows.
 */
const sizeBoundEvents: EventMap = {
  'size://state': [
    [
      {
        path: OMEGA_DOCUMENTS_PATH,
        state: 'ready',
        source: 'index',
        sizeBytes: 987_654_321,
        isLowerBound: true,
        skippedRoots: ['Desktop', 'Downloads', 'Mail'],
        skippedMore: 2,
      },
      {
        path: OMEGA_MEDIA_PATH,
        state: 'na',
        source: 'index',
        sizeBytes: null,
        naReason: 'denied',
      },
      {
        path: OMEGA_DOCUMENTS_PATH,
        state: 'calculating',
        source: 'index',
        sizeBytes: null,
      },
    ],
  ],
}

function scenarioForTheme(theme: ThemeName, spec: ThemedScenarioSpec): PlaywrightScenario {
  return {
    ...spec.base,
    commands: { load_config: { ...THEME_CONFIGS[theme], ...spec.config }, ...spec.commands },
  }
}

function themedScenario(
  base: ScenarioExtras,
  commands: CommandMap,
  config: Partial<AppConfig> = {},
): ThemedScenarios {
  const spec = { base: base, commands: commands, config: config }
  return { light: scenarioForTheme('light', spec), dark: scenarioForTheme('dark', spec) }
}

function zoomedScenario(
  base: ScenarioExtras,
  commands: CommandMap,
  layoutByTheme: Record<ThemeName, Partial<AppConfig['layout']>>,
): ThemedScenarios {
  const layoutFor = (theme: ThemeName) => ({
    ...THEME_CONFIGS[theme].layout,
    ...layoutByTheme[theme],
  })
  return {
    light: scenarioForTheme('light', {
      base: base,
      commands: commands,
      config: { layout: layoutFor('light') },
    }),
    dark: scenarioForTheme('dark', {
      base: base,
      commands: commands,
      config: { layout: layoutFor('dark') },
    }),
  }
}

function permissionDeniedScenario(base: ScenarioExtras): ThemedScenarios {
  return themedScenario({ ...base, commandErrors: { list_dir: ACCESS_DENIED_MESSAGE } }, {})
}

/** Search everywhere states: favourites configured, Everything ready by default. */
function searchScenario(
  commands: CommandMap,
  platform: PlatformOs,
  extra: Pick<PlaywrightScenario, 'commandErrors' | 'delaysMs'> = {},
): ThemedScenarios {
  const shared: CommandMap = {
    queue_snapshot: emptyQueueSnapshot,
    folder_size_index_status: everythingAvailable,
    load_session: { ...rootSession, recentFolders: searchRecentFolders },
    ...commands,
  }
  return themedScenario({ platform: platform, ...extra }, shared, { favourites: searchFavourites })
}

const macSearchSession = {
  activePane: 'left',
  leftPath: '/Users/alex',
  rightPath: '/Users/alex',
} as const

function macSearchScenario(
  commands: CommandMap,
  extra: Pick<PlaywrightScenario, 'commandErrors' | 'delaysMs'> = {},
) {
  return searchScenario({ load_session: macSearchSession, ...commands }, 'macos', extra)
}

/** Settings on a Mac with the folder-size index, per theme. */
function searchIndexScenario(config: Partial<AppConfig>, commands: CommandMap): ThemedScenarios {
  return themedScenario(
    { platform: 'macos' },
    { queue_snapshot: emptyQueueSnapshot, ...commands },
    { ...searchIndexTogglesOn, ...config },
  )
}

const overflowFavourites = [
  'C:\\Users\\Omega\\Documents',
  'C:\\Users\\Omega\\Downloads',
  'D:\\projects',
  'E:\\',
  'C:\\Users\\Omega\\Pictures\\Screenshots',
  'D:\\projects\\invoices',
  'C:\\Users\\Omega\\Music',
  'D:\\builds',
  'C:\\Users\\Omega\\Desktop',
]

/** The deep sticky-tree session with the given favourites config, per theme. */
function favouritesTreeScenario(config: Partial<AppConfig>): ThemedScenarios {
  return themedScenario(
    { treeChildrenByPath: stickyTreeChildrenByPath },
    {
      load_session: stickyTreeSession,
      list_dir: stickyTreeListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
    config,
  )
}

export const screenshotScenarios = {
  // The full-window baseline: Everything down on Windows (banner plus the
  // calculate-all toolbar button) with a running job in the collapsed queue.
  fullApp: themedScenario(
    { platform: 'windows' },
    {
      queue_snapshot: expandedQueueSnapshot,
      folder_size_index_status: everythingUnavailable,
    },
  ),
  browsing: themedScenario({}, { queue_snapshot: emptyQueueSnapshot }),
  iconsNarrow: themedScenario(
    {},
    {
      load_session: iconsSession,
      list_dir: paneViewListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  iconsInteractionStates: themedScenario(
    {},
    { load_session: iconsSession, list_dir: paneViewListDir, queue_snapshot: emptyQueueSnapshot },
    { showHiddenFiles: true },
  ),
  thumbnailsFallback: themedScenario(
    { thumbnailFixture },
    {
      load_session: thumbnailsSession,
      list_dir: paneViewListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  thumbnailsInteractionStates: themedScenario(
    {},
    {
      load_session: thumbnailsSession,
      list_dir: paneViewListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  stickyTree: themedScenario(
    { treeChildrenByPath: stickyTreeChildrenByPath },
    {
      load_session: stickyTreeSession,
      list_dir: stickyTreeListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  folderTree: themedScenario(
    { treeChildrenByPath: stickyTreeChildrenByPath },
    {
      load_session: stickyTreeSession,
      list_dir: stickyTreeListDir,
      list_volumes: capacityLevelVolumes,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  deepTree: themedScenario(
    { treeChildrenByPath: deepTreeChildrenByPath },
    {
      load_session: deepTreeSession,
      list_dir: deepTreeListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  tabs: themedScenario({}, { load_session: multiTabSession, queue_snapshot: emptyQueueSnapshot }),
  tabDrag: themedScenario(
    {},
    {
      load_session: tabDragSession,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  tabDragZoomed: zoomedScenario(
    {},
    { load_session: tabDragSession, queue_snapshot: emptyQueueSnapshot },
    { light: { zoom: '150' }, dark: { zoom: '80' } },
  ),
  invalidTabDrag: themedScenario(
    {},
    {
      load_session: invalidTabDragSession,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  favourites: themedScenario(
    {},
    { load_session: multiTabSession, queue_snapshot: emptyQueueSnapshot },
    { favourites: FAVOURITES_FIXTURE },
  ),
  favouritesCollapsed: favouritesTreeScenario({
    favourites: overflowFavourites.slice(0, COLLAPSED_FAVOURITES_COUNT),
    favouritesCollapsed: true,
  }),
  favouritesPanel: favouritesTreeScenario({
    favourites: overflowFavourites,
    favouriteNames: { [PROJECTS_ROOT]: 'Code' },
  }),
  breadcrumbs: themedScenario(
    { platform: 'windows' },
    {
      load_session: deepBreadcrumbSession,
      list_dir: deepBreadcrumbListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
    {
      layout: {
        ...lightConfig.layout,
        paneSplit: BREADCRUMB_PANE_SPLIT,
      },
    },
  ),
  breadcrumbsZoomed: zoomedScenario(
    { platform: 'windows' },
    {
      load_session: deepBreadcrumbSession,
      list_dir: deepBreadcrumbListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
    {
      light: { paneSplit: BREADCRUMB_PANE_SPLIT, zoom: '125' },
      dark: { paneSplit: BREADCRUMB_PANE_SPLIT, zoom: '80' },
    },
  ),
  fileTypes: themedScenario({}, { list_dir: fileTypesListDir, queue_snapshot: emptyQueueSnapshot }),
  relativeDates: themedScenario(
    {},
    { list_dir: relativeDatesListDir, queue_snapshot: emptyQueueSnapshot },
    RELATIVE_DATES_CONFIG,
  ),
  loading: themedScenario(
    {
      delaysMs: {
        list_dir: LOADING_DELAY_MS,
      },
    },
    {},
  ),
  empty: themedScenario({}, { load_session: rootSession, list_dir: emptyRootListDir }),
  error: themedScenario(
    {
      commandErrors: {
        list_dir: DIRECTORY_TIMEOUT_MESSAGE,
      },
    },
    {},
  ),
  permission: permissionDeniedScenario({}),
  sizes: themedScenario(
    {
      events: {
        'size://state': [
          [
            {
              path: OMEGA_DOCUMENTS_PATH,
              state: 'calculating',
              source: 'manual',
              sizeBytes: null,
            },
            {
              path: OMEGA_MEDIA_PATH,
              state: 'ready',
              source: 'everything',
              sizeBytes: 987_654_321,
            },
          ],
        ],
      },
    },
    {},
  ),
  sizeBounds: themedScenario({ events: sizeBoundEvents }, { queue_snapshot: emptyQueueSnapshot }),
  itemsSortPending: themedScenario(
    {
      delaysMs: {
        sort_active_items: ITEMS_SORT_PENDING_DELAY_MS,
      },
    },
    {
      load_session: itemsSortPendingSession,
      list_dir: itemsSortPendingListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  // The drag badge only exists while an OS drag session is live, so
  // `start_native_drag` is held open for the duration of the screenshot — the
  // real command resolves only when the drag ends.
  nativeDrag: themedScenario(
    {
      delaysMs: {
        start_native_drag: HELD_OPEN_DELAY_MS,
      },
    },
    {},
  ),
  // Same, zoomed: the badge is positioned in viewport pixels but rendered inside
  // the zoomed root, so its offsets have to cancel the zoom factor.
  nativeDragZoomed: zoomedScenario(
    { delaysMs: { start_native_drag: HELD_OPEN_DELAY_MS } },
    {},
    { light: { zoom: '150' }, dark: { zoom: '80' } },
  ),
  queueCollapsed: themedScenario({}, { queue_snapshot: expandedQueueSnapshot }),
  queueExpanded: themedScenario(
    {
      events: {
        'queue://progress': expandedQueueProgressEvents,
      },
    },
    { queue_snapshot: expandedQueueSeedSnapshot },
  ),
  queueManyPending: themedScenario({}, { queue_snapshot: manyPendingQueueSnapshot }),
  queueDeleting: themedScenario(
    {
      events: {
        'queue://progress': deletingQueueProgressEvents,
      },
    },
    { queue_snapshot: deletingQueueSnapshot },
  ),
  queueLongPath: themedScenario({}, { queue_snapshot: longPathQueueSnapshot }),
  conflict: themedScenario({}, { queue_snapshot: conflictQueueSnapshot }),
  paneContextMenu: themedScenario(
    {},
    {
      queue_snapshot: emptyQueueSnapshot,
      load_native_menu: contextMenuFixtures.emptyNativeExtras,
    },
  ),
  rowContextMenu: themedScenario(
    { platform: 'windows' },
    {
      queue_snapshot: emptyQueueSnapshot,
      load_native_menu: contextMenuFixtures.nativeExtras,
    },
  ),
  rowContextMenuLoading: themedScenario(
    {
      delaysMs: {
        load_native_menu: LOADING_DELAY_MS,
      },
      platform: 'windows',
    },
    {
      queue_snapshot: emptyQueueSnapshot,
      load_native_menu: contextMenuFixtures.nativeExtras,
    },
  ),
  rowContextMenuFailure: themedScenario(
    {
      commandErrors: {
        load_native_menu: contextMenuFixtures.nativeFailureMessage,
      },
      platform: 'windows',
    },
    {
      queue_snapshot: emptyQueueSnapshot,
      load_native_menu: contextMenuFixtures.emptyNativeExtras,
    },
  ),
  defaultAppDialog: themedScenario(
    { platform: 'macos' },
    {
      list_dir: fileTypesListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  defaultAppDialogError: themedScenario(
    { platform: 'macos' },
    {
      list_dir: fileTypesListDir,
      queue_snapshot: emptyQueueSnapshot,
      set_default_application: {
        handled: false,
        message: 'default-application-rejected-dynamic-type',
      },
    },
  ),
  trash: themedScenario(
    {},
    {
      load_session: trashSession,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  // Eject is macOS-only (Windows uses the native shell "Eject"), so pin the
  // removable-drive tree menu to macOS to capture the eject entry deterministically.
  ejectMenu: themedScenario(
    { platform: 'macos' },
    {
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  ejectRefused: themedScenario(
    { platform: 'macos' },
    {
      queue_snapshot: emptyQueueSnapshot,
      eject_volume: ejectRefused,
    },
  ),
  everythingBanner: themedScenario(
    { platform: 'windows' },
    {
      queue_snapshot: emptyQueueSnapshot,
      folder_size_index_status: everythingUnavailable,
    },
  ),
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
  permissionWindows: permissionDeniedScenario({ platform: 'windows' }),
  permissionMacos: permissionDeniedScenario({ platform: 'macos' }),
} satisfies Record<string, ThemedScenarios>
