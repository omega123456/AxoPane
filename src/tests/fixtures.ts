import type { AppConfig, IpcCommandMap } from '@/lib/types/ipc'
import { filesystemFixtures } from './fixtures/filesystem.fixtures'
import { nativeMenuFixtures } from './fixtures/native-menu.fixtures'
import { CURRENT_APP_VERSION } from './utils/fixture-constants'
import { EVERYTHING_INDEX_READY } from './utils/index-status-fixtures'

const INVOICE_MATCH_END = 7

const FIXTURE_APP_CONFIG: AppConfig = {
  theme: 'dark',
  showHiddenFiles: false,
  dismissedEverythingBanner: false,
  updateCheckInterval: '1d',
  logLevel: 'info',
  dateFormat: 'ymd',
  showTime: false,
  showSeconds: false,
  relativeDates: false,
  autoFolderSize: true,
  autoExpandActiveQueueToasts: false,
  favourites: [],
  favouriteNames: {},
  favouritesCollapsed: false,
  indexExclusions: [],
  indexFolders: false,
  indexFiles: false,
  keybindings: {},
  columns: [
    { key: 'name', visible: true },
    { key: 'size', visible: true },
    { key: 'items', visible: true },
    { key: 'type', visible: true },
    { key: 'modified', visible: true },
    { key: 'created', visible: false },
  ],
  layout: {
    detailsVisible: false,
    treeWidthPx: 212,
    favouritesHeightPx: 112,
    paneSplit: 0.5,
    columnWidths: {
      name: 320,
      size: 96,
      items: 72,
      type: 136,
      modified: 128,
      created: 128,
    },
    defaultPaneMode: 'dual',
    defaultViewMode: 'details',
    restoreSession: true,
    zoom: '100',
  },
}

export const fixtures: {
  [CommandName in keyof IpcCommandMap]: IpcCommandMap[CommandName]['response']
} = {
  ...filesystemFixtures,
  ...nativeMenuFixtures,
  open_path: undefined,
  restart_as_admin: undefined,
  open_full_disk_access_settings: undefined,
  set_window_theme: undefined,
  get_window_backdrop: 'solid',
  write_file_clipboard: undefined,
  read_file_clipboard: { mode: 'copy', items: [] },
  clear_file_clipboard: undefined,
  paste_clipboard_content: null,
  folder_size_index_status: EVERYTHING_INDEX_READY,
  search_query: {
    queryId: 1,
    offset: 0,
    total: 2,
    truncated: false,
    items: [
      {
        path: 'C:\\Users\\alex\\Invoices',
        name: 'Invoices',
        parentPath: 'C:\\Users\\alex',
        isDir: true,
        modifiedAt: '2026-11-01T09:30:00Z',
        nameRanges: [[0, INVOICE_MATCH_END]],
        parentRanges: [],
      },
      {
        path: 'C:\\Users\\alex\\Documents\\invoice-0412.pdf',
        name: 'invoice-0412.pdf',
        parentPath: 'C:\\Users\\alex\\Documents',
        isDir: false,
        modifiedAt: '2026-10-30T14:05:00Z',
        nameRanges: [[0, INVOICE_MATCH_END]],
        parentRanges: [],
      },
    ],
    capabilities: { backend: 'everything', foldersOnly: false },
  },
  search_page: {
    queryId: 1,
    offset: 50,
    total: 2,
    truncated: false,
    items: [],
    capabilities: { backend: 'everything', foldersOnly: false },
  },
  search_close: undefined,
  set_size_subscriptions: undefined,
  request_folder_size: undefined,
  request_folder_sizes: undefined,
  request_icons: undefined,
  request_thumbnails: { revision: 0, acceptedCount: 0 },
  cancel_thumbnails: undefined,
  request_visible_item_counts: undefined,
  sort_active_items: {
    kind: 'ready',
    context: {
      paneId: 'left',
      tabId: 'left-tab-1',
      requestId: 1,
      path: 'C:\\Users\\Omega',
    },
    path: 'C:\\Users\\Omega',
    entries: [],
  },
  cancel_size: {
    cancelled: false,
  },
  cancel_sizes: {
    cancelled: 0,
  },
  add_index_exclusion: {
    exclusions: [],
    outcomes: [],
  },
  remove_index_exclusion: {
    exclusions: [],
  },
  pick_index_exclusions: {
    paths: [],
  },
  retry_folder_size_index: undefined,
  rebuild_folder_size_index: undefined,
  folder_size_index_storage: {
    directory: '/Users/omega/Library/Caches/com.axopane.app',
    sizeBytes: 78_643_200,
    folderCount: 658_631,
    fileCount: 4_193_422,
  },
  set_tab_watch: undefined,
  load_config: FIXTURE_APP_CONFIG,
  save_config: FIXTURE_APP_CONFIG,
  load_session: {
    activePane: 'left',
    leftPath: 'C:\\Users\\Omega',
    rightPath: 'D:\\projects',
  },
  save_session: {
    activePane: 'left',
    leftPath: 'C:\\Users\\Omega',
    rightPath: 'D:\\projects',
  },
  start_op: 'op-1',
  pause_op: undefined,
  resume_op: undefined,
  cancel_op: undefined,
  skip_op: undefined,
  retry_op: undefined,
  reorder_ops: undefined,
  resolve_conflict: undefined,
  queue_snapshot: [],
  has_unfinished_ops: false,
  log_frontend: undefined,
  read_logs: [
    {
      id: 0,
      timestamp: '2026-06-30T09:15:04Z',
      level: 'info',
      target: 'file_explorer_lib::ipc',
      message: 'listed directory C:\\Users\\Omega (128 entries)',
    },
    {
      id: 1,
      timestamp: '2026-06-30T09:15:07Z',
      level: 'warn',
      target: 'file_explorer_lib::watch',
      message: 'watch backlog draining slowly for D:\\projects',
    },
    {
      id: 2,
      timestamp: '2026-06-30T09:15:09Z',
      level: 'error',
      target: 'file_explorer_lib::ops',
      message: 'copy failed: permission denied (E:\\backup\\report.pdf)',
    },
    {
      id: 3,
      timestamp: '2026-06-30T09:15:12Z',
      level: 'debug',
      target: 'file_explorer_lib::frontend',
      message: '[frontend] settings modal opened',
    },
  ],
  set_log_level: undefined,
  start_native_drag: undefined,
}

export type UpdateMetadataFixture = {
  rid: number
  currentVersion: string
  version: string
  date?: string
  body?: string
  rawJson: Record<string, unknown>
}

type PluginCommand<Request, Response> = { request: Request; response: Response }

export type PluginCommandMap = {
  'plugin:app|version': PluginCommand<Record<string, never>, string>
  'plugin:updater|check': PluginCommand<Record<string, unknown>, UpdateMetadataFixture | null>
  'plugin:updater|download_and_install': PluginCommand<{ rid: number }, null>
  'plugin:process|restart': PluginCommand<Record<string, never>, null>
  'plugin:resources|close': PluginCommand<{ rid: number }, null>
}

export const pluginFixtures: {
  [CommandName in keyof PluginCommandMap]: PluginCommandMap[CommandName]['response']
} = {
  'plugin:app|version': CURRENT_APP_VERSION,
  'plugin:updater|check': null,
  'plugin:updater|download_and_install': null,
  'plugin:process|restart': null,
  'plugin:resources|close': null,
}
