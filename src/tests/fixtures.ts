import type { AppConfig, IpcCommandMap } from '@/lib/types/ipc'
import { CURRENT_APP_VERSION, OMEGA_HOME } from './utils/fixture-constants'
import { EVERYTHING_INDEX_READY } from './utils/index-status-fixtures'
import {
  beginSessionResponse,
  sessionBaseline,
  sessionRangeResponse,
} from './utils/session-fixtures'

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

const FIXTURE_BEGIN_SESSION = beginSessionResponse({
  tabId: 'left-tab-1',
  path: OMEGA_HOME,
  entries: [],
})

export const fixtures: {
  [CommandName in keyof IpcCommandMap]: IpcCommandMap[CommandName]['response']
} = {
  get_initial_shell: {
    panes: [
      {
        id: 'left',
        title: 'Left pane',
        path: 'C:\\Users\\Omega',
        placeholderHeading: '',
        placeholderBody: '',
      },
      {
        id: 'right',
        title: 'Right pane',
        path: 'D:\\projects',
        placeholderHeading: '',
        placeholderBody: '',
      },
    ],
    treeRoots: [
      { id: 'this-pc', label: 'This PC' },
      { id: 'projects', label: 'Projects' },
    ],
  },
  list_dir: {
    path: 'C:\\Users\\Omega',
    entries: [
      {
        id: 'docs',
        name: 'Documents',
        path: 'C:\\Users\\Omega\\Documents',
        isDir: true,
        sizeBytes: null,
        itemCount: 12,
        typeLabel: 'Folder',
        modifiedAt: '2026-06-20T10:15:00Z',
        createdAt: '2026-06-01T10:15:00Z',
        attributes: [],
        isHidden: false,
        isSystem: false,
      },
      {
        id: 'media',
        name: 'Media',
        path: 'C:\\Users\\Omega\\Media',
        isDir: true,
        sizeBytes: null,
        itemCount: 8,
        typeLabel: 'Folder',
        modifiedAt: '2026-06-21T10:15:00Z',
        createdAt: '2026-05-01T10:15:00Z',
        attributes: [],
        isHidden: false,
        isSystem: false,
      },
      {
        id: 'report',
        name: 'Report.txt',
        path: 'C:\\Users\\Omega\\Report.txt',
        isDir: false,
        sizeBytes: 2048,
        itemCount: null,
        typeLabel: 'TXT file',
        modifiedAt: '2026-06-22T10:15:00Z',
        createdAt: '2026-06-10T10:15:00Z',
        attributes: [],
        isHidden: false,
        isSystem: false,
      },
    ],
  },
  begin_directory_session: FIXTURE_BEGIN_SESSION,
  get_directory_session_range: sessionRangeResponse({ pageIndex: 0, entries: [], totalRows: 0 }),
  revise_directory_session_view: {
    ...FIXTURE_BEGIN_SESSION,
    baseline: sessionBaseline({ viewRevision: 1 }),
  },
  release_directory_session: {
    released: true,
  },
  list_tree_children: {
    path: 'C:\\Users\\Omega',
    children: [
      {
        name: 'Documents',
        path: 'C:\\Users\\Omega\\Documents',
        expandability: 'nonEmpty',
      },
      {
        name: 'Media',
        path: 'C:\\Users\\Omega\\Media',
        expandability: 'unknown',
      },
    ],
  },
  create_folder: {
    id: 'C:\\Users\\Omega\\New folder',
    name: 'New folder',
    path: 'C:\\Users\\Omega\\New folder',
    isDir: true,
    sizeBytes: null,
    itemCount: 0,
    typeLabel: 'Folder',
    modifiedAt: '2026-06-24T10:15:00Z',
    createdAt: '2026-06-24T10:15:00Z',
    attributes: [],
    isHidden: false,
    isSystem: false,
  },
  create_file: {
    id: 'C:\\Users\\Omega\\New file.txt',
    name: 'New file.txt',
    path: 'C:\\Users\\Omega\\New file.txt',
    isDir: false,
    sizeBytes: 0,
    itemCount: null,
    typeLabel: 'TXT file',
    modifiedAt: '2026-06-24T10:15:00Z',
    createdAt: '2026-06-24T10:15:00Z',
    attributes: [],
    isHidden: false,
    isSystem: false,
  },
  rename_entry: {
    id: 'C:\\Users\\Omega\\Renamed',
    name: 'Renamed',
    path: 'C:\\Users\\Omega\\Renamed',
    isDir: true,
    sizeBytes: null,
    itemCount: 0,
    typeLabel: 'Folder',
    modifiedAt: '2026-06-24T10:15:00Z',
    createdAt: '2026-06-24T10:15:00Z',
    attributes: [],
    isHidden: false,
    isSystem: false,
  },
  move_to_trash: undefined,
  list_trash: {
    entries: [
      {
        id: 'report.txt',
        name: 'report.txt',
        originalPath: 'C:\\Users\\Omega\\Documents\\report.txt',
        sizeBytes: 2048,
        isDir: false,
        deletedAt: 1_750_000_000,
      },
      {
        id: 'old-folder',
        name: 'old-folder',
        originalPath: 'C:\\Users\\Omega\\old-folder',
        sizeBytes: null,
        isDir: true,
        deletedAt: 1_750_000_100,
      },
    ],
  },
  restore_from_trash: undefined,
  empty_trash: undefined,
  delete_from_trash: undefined,
  open_path: undefined,
  restart_as_admin: undefined,
  open_full_disk_access_settings: undefined,
  set_window_theme: undefined,
  get_window_backdrop: 'solid',
  write_file_clipboard: undefined,
  read_file_clipboard: { mode: 'copy', items: [] },
  clear_file_clipboard: undefined,
  load_native_menu: {
    requestId: 'fixture-native-request',
    items: [
      {
        id: 'fixture-open-with',
        label: 'Open with Fixture',
        enabled: true,
        danger: false,
        canonicalActionKind: 'openWith',
        normalizedVerb: 'OpenWith',
        invokeToken: 'native:fixture-native-request:1',
        icon: null,
        children: [],
      },
      {
        id: 'fixture-archive-tools',
        label: 'Fixture archive tools',
        enabled: true,
        danger: false,
        canonicalActionKind: null,
        normalizedVerb: null,
        invokeToken: null,
        icon: null,
        children: [
          {
            id: 'fixture-compress',
            label: 'Add to fixture.zip',
            enabled: true,
            danger: false,
            canonicalActionKind: 'compress',
            normalizedVerb: 'compress',
            invokeToken: 'native:fixture-native-request:2',
            icon: null,
            children: [],
          },
          {
            id: 'fixture-extract',
            label: 'Extract with Fixture',
            enabled: true,
            danger: false,
            canonicalActionKind: 'extract',
            normalizedVerb: 'extract',
            invokeToken: 'native:fixture-native-request:3',
            icon: null,
            children: [],
          },
          {
            id: 'fixture-share-with-team',
            label: 'Share with team',
            enabled: true,
            danger: false,
            canonicalActionKind: null,
            normalizedVerb: 'sharewithteam',
            invokeToken: 'native:fixture-native-request:4',
            icon: null,
            children: [],
          },
        ],
      },
      {
        id: 'fixture-open-terminal',
        label: 'Open in Fixture Terminal',
        enabled: true,
        danger: false,
        canonicalActionKind: null,
        normalizedVerb: 'openinfixtureterminal',
        invokeToken: 'native:fixture-native-request:5',
        icon: {
          kind: 'dataUrl',
          dataUrl: 'data:image/png;base64,RkFLRQ==',
          alt: 'Fixture icon',
        },
        children: [],
      },
    ],
  },
  warm_native_menus: undefined,
  invoke_native_menu_action: {
    handled: true,
    message: 'invoked:fixture',
  },
  show_properties: {
    handled: false,
    message: 'unsupported',
  },
  open_with: {
    handled: false,
    message: 'unsupported',
  },
  list_applications: {
    apps: [
      {
        name: 'Fixture Preview',
        bundlePath: '/Applications/Fixture Preview.app',
        bundleId: 'com.example.fixture-preview',
        iconDataUrl: 'data:image/png;base64,RkFLRQ==',
      },
      {
        name: 'Fixture Text Edit',
        bundlePath: '/Applications/Fixture Text Edit.app',
        bundleId: 'com.example.fixture-textedit',
        iconDataUrl: null,
      },
    ],
  },
  set_default_application: {
    handled: true,
    message: 'default-application-set',
  },
  get_default_application: {
    app: {
      name: 'Fixture Preview',
      bundlePath: '/Applications/Fixture Preview.app',
      bundleId: 'com.example.fixture-preview',
      iconDataUrl: 'data:image/png;base64,RkFLRQ==',
    },
  },
  list_volumes: [
    {
      mountRoot: 'Z:\\',
      label: 'Share',
      totalBytes: 500_000_000,
      freeBytes: 200_000_000,
      isNetwork: true,
      isRemovable: false,
    },
    {
      mountRoot: 'C:\\',
      label: 'Windows',
      totalBytes: 1_000_000_000,
      freeBytes: 500_000_000,
      isNetwork: false,
      isRemovable: false,
    },
    {
      mountRoot: 'D:\\',
      label: 'Projects',
      totalBytes: 2_000_000_000,
      freeBytes: 1_400_000_000,
      isNetwork: false,
      isRemovable: false,
    },
    {
      mountRoot: 'E:\\',
      label: 'USB Stick',
      totalBytes: 64_000_000,
      freeBytes: 32_000_000,
      isNetwork: false,
      isRemovable: true,
    },
  ],
  eject_volume: {
    handled: true,
    message: null,
  },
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
