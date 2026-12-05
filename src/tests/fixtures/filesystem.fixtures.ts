import type { IpcCommandMap } from '@/lib/types/ipc'
import { OMEGA_HOME } from '@/tests/utils/fixture-constants'
import {
  beginSessionResponse,
  sessionBaseline,
  sessionRangeResponse,
} from '@/tests/utils/session-fixtures'

const FIXTURE_BEGIN_SESSION = beginSessionResponse({
  tabId: 'left-tab-1',
  path: OMEGA_HOME,
  entries: [],
})

export const filesystemFixtures: Pick<
  { [CommandName in keyof IpcCommandMap]: IpcCommandMap[CommandName]['response'] },
  | 'get_initial_shell'
  | 'list_dir'
  | 'begin_directory_session'
  | 'get_directory_session_range'
  | 'revise_directory_session_view'
  | 'release_directory_session'
  | 'list_tree_children'
  | 'create_folder'
  | 'create_file'
  | 'rename_entry'
  | 'move_to_trash'
  | 'list_trash'
  | 'restore_from_trash'
  | 'empty_trash'
  | 'delete_from_trash'
  | 'list_volumes'
  | 'eject_volume'
> = {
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
}
