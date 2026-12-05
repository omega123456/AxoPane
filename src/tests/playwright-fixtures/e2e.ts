import type { AppConfig, ListDirResponse, SessionState } from '@/lib/types/ipc'
import { TRASH_PATH } from '@/lib/trash'
import { OMEGA_HOME, PROJECTS_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { sessionTab } from '@/tests/utils/tab-fixtures'
import { deepBreadcrumbListDir, deepBreadcrumbSession } from './breadcrumbs'
import { contextMenuFixtures } from './context-menu'
import { fileTypesListDir } from './file-types'
import { itemsSortPendingListDir, itemsSortPendingSession } from './item-counts'
import { iconsSession, paneViewListDir, thumbnailFixture, thumbnailsSession } from './pane-views'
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
import { relativeDatesListDir } from './relative-dates'
import {
  favouritesTreeScenario,
  HELD_OPEN_DELAY_MS,
  lightConfig,
  permissionDeniedScenario,
  rootSession,
  themedScenario,
  zoomedScenario,
  type EventMap,
  type ThemedScenarios,
} from './scenario-builders'
import { searchScreenshotScenarios } from './search-scenarios'
import { capacityLevelVolumes, ejectRefused, everythingUnavailable } from './states'
import {
  deepTreeChildrenByPath,
  deepTreeListDir,
  deepTreeSession,
  stickyTreeChildrenByPath,
  stickyTreeListDir,
  stickyTreeSession,
} from './tree'

export type { PlaywrightScenario } from './scenario-builders'

const BREADCRUMB_PANE_SPLIT = 0.18
const DIRECTORY_TIMEOUT_MESSAGE = 'Directory refresh failed: device timeout.'
const OMEGA_DOCUMENTS_PATH = windowsChildPath(OMEGA_HOME, 'Documents')
const OMEGA_MEDIA_PATH = windowsChildPath(OMEGA_HOME, 'Media')
const FAVOURITES_FIXTURE = [OMEGA_DOCUMENTS_PATH, PROJECTS_ROOT, 'E:\\']
const COLLAPSED_FAVOURITES_COUNT = 3
const LOADING_DELAY_MS = 1_500
const ITEMS_SORT_PENDING_DELAY_MS = 5_000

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

const emptyRootListDir: ListDirResponse = { path: 'C:\\', entries: [] }

const trashSession: SessionState = {
  activePane: 'left',
  leftPath: TRASH_PATH,
  rightPath: PROJECTS_ROOT,
}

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

export const screenshotScenarios = {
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
  tabDrag: themedScenario({}, { load_session: tabDragSession, queue_snapshot: emptyQueueSnapshot }),
  tabDragZoomed: zoomedScenario(
    {},
    { load_session: tabDragSession, queue_snapshot: emptyQueueSnapshot },
    { light: { zoom: '150' }, dark: { zoom: '80' } },
  ),
  invalidTabDrag: themedScenario(
    {},
    { load_session: invalidTabDragSession, queue_snapshot: emptyQueueSnapshot },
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
    { layout: { ...lightConfig.layout, paneSplit: BREADCRUMB_PANE_SPLIT } },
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
  loading: themedScenario({ delaysMs: { list_dir: LOADING_DELAY_MS } }, {}),
  empty: themedScenario({}, { load_session: rootSession, list_dir: emptyRootListDir }),
  error: themedScenario({ commandErrors: { list_dir: DIRECTORY_TIMEOUT_MESSAGE } }, {}),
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
    { delaysMs: { sort_active_items: ITEMS_SORT_PENDING_DELAY_MS } },
    {
      load_session: itemsSortPendingSession,
      list_dir: itemsSortPendingListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
  ),
  nativeDrag: themedScenario({ delaysMs: { start_native_drag: HELD_OPEN_DELAY_MS } }, {}),
  nativeDragZoomed: zoomedScenario(
    { delaysMs: { start_native_drag: HELD_OPEN_DELAY_MS } },
    {},
    { light: { zoom: '150' }, dark: { zoom: '80' } },
  ),
  queueCollapsed: themedScenario({}, { queue_snapshot: expandedQueueSnapshot }),
  queueExpanded: themedScenario(
    { events: { 'queue://progress': expandedQueueProgressEvents } },
    { queue_snapshot: expandedQueueSeedSnapshot },
  ),
  queueManyPending: themedScenario({}, { queue_snapshot: manyPendingQueueSnapshot }),
  queueDeleting: themedScenario(
    { events: { 'queue://progress': deletingQueueProgressEvents } },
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
    { delaysMs: { load_native_menu: LOADING_DELAY_MS }, platform: 'windows' },
    {
      queue_snapshot: emptyQueueSnapshot,
      load_native_menu: contextMenuFixtures.nativeExtras,
    },
  ),
  rowContextMenuFailure: themedScenario(
    {
      commandErrors: { load_native_menu: contextMenuFixtures.nativeFailureMessage },
      platform: 'windows',
    },
    {
      queue_snapshot: emptyQueueSnapshot,
      load_native_menu: contextMenuFixtures.emptyNativeExtras,
    },
  ),
  defaultAppDialog: themedScenario(
    { platform: 'macos' },
    { list_dir: fileTypesListDir, queue_snapshot: emptyQueueSnapshot },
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
  trash: themedScenario({}, { load_session: trashSession, queue_snapshot: emptyQueueSnapshot }),
  ejectMenu: themedScenario({ platform: 'macos' }, { queue_snapshot: emptyQueueSnapshot }),
  ejectRefused: themedScenario(
    { platform: 'macos' },
    { queue_snapshot: emptyQueueSnapshot, eject_volume: ejectRefused },
  ),
  everythingBanner: themedScenario(
    { platform: 'windows' },
    {
      queue_snapshot: emptyQueueSnapshot,
      folder_size_index_status: everythingUnavailable,
    },
  ),
  ...searchScreenshotScenarios,
  permissionWindows: permissionDeniedScenario({ platform: 'windows' }),
  permissionMacos: permissionDeniedScenario({ platform: 'macos' }),
} satisfies Record<string, ThemedScenarios>
