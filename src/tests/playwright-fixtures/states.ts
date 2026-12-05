import type {
  FolderSizeIndexStatus,
  ListDirResponse,
  MenuActionStatus,
  VolumeInfo,
} from '@/lib/types/ipc'
import {
  EVERYTHING_INDEX_READY,
  EVERYTHING_INDEX_UNAVAILABLE,
  macIndexStatus,
} from '@/tests/utils/index-status-fixtures'

export const emptyListDir: ListDirResponse = {
  path: 'C:\\Users\\Omega',
  entries: [],
}

export const everythingUnavailable: FolderSizeIndexStatus = EVERYTHING_INDEX_UNAVAILABLE

export const everythingAvailable: FolderSizeIndexStatus = EVERYTHING_INDEX_READY

export const noFolderSizeBackend: FolderSizeIndexStatus = {
  backend: 'none',
  isAvailable: false,
  state: 'unavailable',
  fileNamesAvailable: false,
}

export const macIndexStatuses = {
  notReady: macIndexStatus({ state: 'notReady', fileNamesAvailable: false }),
  indexing: macIndexStatus({ state: 'indexing', itemsScanned: 1_234_567 }),
  updating: macIndexStatus({ state: 'updating' }),
  upToDate: macIndexStatus(),
  pausedLowPower: macIndexStatus({ state: 'paused', pauseReason: 'lowPowerMode' }),
  pausedThermal: macIndexStatus({ state: 'paused', pauseReason: 'thermal' }),
} satisfies Record<string, FolderSizeIndexStatus>

export const capacityLevelVolumes: VolumeInfo[] = [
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
    totalBytes: 1_000_000_000,
    freeBytes: 90_000_000,
    isNetwork: false,
    isRemovable: false,
  },
  {
    mountRoot: 'E:\\',
    label: 'USB Stick',
    totalBytes: 64_000_000,
    freeBytes: 2_560_000,
    isNetwork: false,
    isRemovable: true,
  },
  {
    mountRoot: 'Z:\\',
    label: 'Share',
    totalBytes: 500_000_000,
    freeBytes: 200_000_000,
    isNetwork: true,
    isRemovable: false,
  },
]

export const ejectRefused: MenuActionStatus = {
  handled: false,
  message: 'USB Stick (E:) is in use. Close any open files and try again.',
}
