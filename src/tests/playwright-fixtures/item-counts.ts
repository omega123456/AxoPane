import type {
  ActiveItemsSortResponse,
  IpcEventMap,
  ListDirResponse,
  SessionState,
  VisibleItemCountsRequest,
} from '@/lib/types/ipc'
import { sessionTab } from '@/tests/utils/tab-fixtures'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'

export const itemsSortPendingSession: SessionState = {
  activePane: 'left',
  leftPath: 'C:\\Users\\Omega',
  rightPath: 'D:\\projects',
  left: {
    activeTabIndex: 0,
    tabs: [sessionTab('C:\\Users\\Omega', { sortKey: 'items', sortDirection: 'desc' })],
  },
}

export const itemsSortPendingListDir: ListDirResponse = {
  path: 'C:\\Users\\Omega',
  entries: [
    directoryEntry('C:\\Users\\Omega\\Documents', {
      id: 'docs',
      modifiedAt: '2026-06-20T10:15:00Z',
      createdAt: '2026-06-01T10:15:00Z',
    }),
    directoryEntry('C:\\Users\\Omega\\Designs', {
      id: 'designs',
      modifiedAt: '2026-06-18T10:15:00Z',
      createdAt: '2026-05-28T10:15:00Z',
    }),
    fileEntry('C:\\Users\\Omega\\Report.txt', {
      id: 'report',
      sizeBytes: 2048,
      typeLabel: 'TXT file',
      modifiedAt: '2026-06-22T10:15:00Z',
      createdAt: '2026-06-10T10:15:00Z',
    }),
  ],
}

export const itemsSortReadyResponse: ActiveItemsSortResponse = {
  kind: 'ready',
  context: {
    paneId: 'left',
    tabId: 'left-tab-1',
    requestId: 1,
    path: 'C:\\Users\\Omega',
  },
  path: 'C:\\Users\\Omega',
  entries: [
    {
      ...itemsSortPendingListDir.entries[0],
      itemCount: 18,
    },
    {
      ...itemsSortPendingListDir.entries[1],
      itemCount: 6,
    },
    itemsSortPendingListDir.entries[2],
  ],
}

export const itemCountFixtureResponse: VisibleItemCountsRequest = {
  context: {
    paneId: 'left',
    tabId: 'left-tab-1',
    requestId: 1,
    path: 'C:\\Users\\Omega',
  },
  paths: ['C:\\Users\\Omega\\Documents', 'C:\\Users\\Omega\\Designs'],
}

export const itemCountFixtureEvents: IpcEventMap['item-count://state'][] = [
  {
    context: itemCountFixtureResponse.context,
    results: [
      { path: 'C:\\Users\\Omega\\Documents', itemCount: 18 },
      { path: 'C:\\Users\\Omega\\Designs', itemCount: 6 },
    ],
    done: true,
  },
]
