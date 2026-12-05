import type { OpProgress, OpSnapshot } from '@/lib/types/ipc'
import { opProgress, queueSnapshotOf } from '@/tests/utils/queue-fixtures'

/** 80 GB, so the card's job total reads like a real media transfer. */
const TRANSFER_TOTAL_BYTES = 85_899_345_920

function bytesFor(percent: number) {
  return Math.round(TRANSFER_TOTAL_BYTES * (percent / 100))
}

type ProgressFrame = {
  completedItems: number
  percent: number
  bytesPerSecond: number
  etaSeconds: number
  currentFileCopiedBytes: number
}

type DeleteFrame = Omit<ProgressFrame, 'currentFileCopiedBytes'>

const DELETE_CURRENT_FILE_BYTES = 1_000_000_000

function activeCopy(overrides: Partial<OpProgress> = {}): OpProgress {
  return opProgress({
    sourceDir: 'D:\\Media\\Archives',
    // The backend ships a bounded preview of the top-level names: the card's
    // collapsed line shows the first two, and expanding it lists the rest.
    itemNames: [
      'Q3-conference-highlights',
      'master-reel-final.mkv',
      'b-roll-package.mov',
      'interviews-raw',
      'colour-graded-v4.mov',
      'audio-stems',
    ],
    destinationDir: 'E:\\Cold-Storage\\2025',
    totalItems: 1248,
    completedItems: 812,
    totalBytes: TRANSFER_TOTAL_BYTES,
    copiedBytes: bytesFor(63),
    progressPercent: 63,
    bytesPerSecond: 260_046_848,
    etaSeconds: 180,
    currentFileName: 'master-reel-final.mkv',
    currentFileCopiedBytes: 12_240_000_000,
    currentFileTotalBytes: 19_760_000_000,
    ...overrides,
  })
}

function progressFrame(frame: ProgressFrame): OpProgress {
  return activeCopy({
    completedItems: frame.completedItems,
    copiedBytes: bytesFor(frame.percent),
    progressPercent: frame.percent,
    bytesPerSecond: frame.bytesPerSecond,
    etaSeconds: frame.etaSeconds,
    currentFileCopiedBytes: frame.currentFileCopiedBytes,
  })
}

function deleteFrame(frame: DeleteFrame): OpProgress {
  return activeCopy({
    operationId: 'op-delete',
    kind: 'delete',
    sourceDir: 'C:\\Users\\Omega\\Downloads',
    itemNames: ['old-export.zip', 'scratch'],
    destinationDir: '',
    totalItems: 84,
    completedItems: frame.completedItems,
    copiedBytes: bytesFor(frame.percent),
    progressPercent: frame.percent,
    bytesPerSecond: frame.bytesPerSecond,
    etaSeconds: frame.etaSeconds,
    currentFileName: 'scratch\\cache.bin',
    currentFileCopiedBytes: Math.round(DELETE_CURRENT_FILE_BYTES * (frame.percent / 100)),
    currentFileTotalBytes: DELETE_CURRENT_FILE_BYTES,
  })
}

function pendingMove(operationId: string): OpSnapshot {
  return {
    progress: opProgress({
      operationId: operationId,
      kind: 'move',
      status: 'pending',
      sourceDir: 'C:\\Downloads',
      itemNames: ['Season 01', 'poster.jpg', 'notes.txt'],
      destinationDir: 'D:\\Sorted',
      totalItems: 32,
      completedItems: 0,
      totalBytes: 21_474_836_480,
      copiedBytes: 0,
      progressPercent: 0,
      bytesPerSecond: 0,
      etaSeconds: null,
      currentFileName: null,
      currentFileCopiedBytes: 0,
      currentFileTotalBytes: 0,
    }),
    conflict: null,
  }
}

export const expandedQueueProgressEvents: OpProgress[] = [
  progressFrame({
    completedItems: 78,
    percent: 6,
    bytesPerSecond: 110_100_480,
    etaSeconds: 880,
    currentFileCopiedBytes: 1_180_000_000,
  }),
  progressFrame({
    completedItems: 156,
    percent: 12.2,
    bytesPerSecond: 188_743_680,
    etaSeconds: 812,
    currentFileCopiedBytes: 2_410_000_000,
  }),
  progressFrame({
    completedItems: 226,
    percent: 17.6,
    bytesPerSecond: 255_852_544,
    etaSeconds: 744,
    currentFileCopiedBytes: 3_470_000_000,
  }),
  progressFrame({
    completedItems: 298,
    percent: 23.2,
    bytesPerSecond: 211_812_352,
    etaSeconds: 662,
    currentFileCopiedBytes: 4_590_000_000,
  }),
  progressFrame({
    completedItems: 372,
    percent: 29,
    bytesPerSecond: 304_087_040,
    etaSeconds: 584,
    currentFileCopiedBytes: 5_720_000_000,
  }),
  progressFrame({
    completedItems: 444,
    percent: 34.6,
    bytesPerSecond: 241_172_480,
    etaSeconds: 516,
    currentFileCopiedBytes: 6_830_000_000,
  }),
  progressFrame({
    completedItems: 514,
    percent: 40.1,
    bytesPerSecond: 335_544_320,
    etaSeconds: 456,
    currentFileCopiedBytes: 7_920_000_000,
  }),
  progressFrame({
    completedItems: 582,
    percent: 45.4,
    bytesPerSecond: 201_326_592,
    etaSeconds: 398,
    currentFileCopiedBytes: 8_960_000_000,
  }),
  progressFrame({
    completedItems: 646,
    percent: 50.4,
    bytesPerSecond: 283_115_520,
    etaSeconds: 342,
    currentFileCopiedBytes: 9_940_000_000,
  }),
  progressFrame({
    completedItems: 690,
    percent: 53.8,
    bytesPerSecond: 197_132_288,
    etaSeconds: 304,
    currentFileCopiedBytes: 10_610_000_000,
  }),
  progressFrame({
    completedItems: 714,
    percent: 55,
    bytesPerSecond: 163_577_856,
    etaSeconds: 264,
    currentFileCopiedBytes: 10_840_000_000,
  }),
  progressFrame({
    completedItems: 736,
    percent: 56.8,
    bytesPerSecond: 239_075_328,
    etaSeconds: 238,
    currentFileCopiedBytes: 11_180_000_000,
  }),
  progressFrame({
    completedItems: 758,
    percent: 58.6,
    bytesPerSecond: 293_601_280,
    etaSeconds: 218,
    currentFileCopiedBytes: 11_540_000_000,
  }),
  progressFrame({
    completedItems: 776,
    percent: 60,
    bytesPerSecond: 230_686_720,
    etaSeconds: 205,
    currentFileCopiedBytes: 11_900_000_000,
  }),
  progressFrame({
    completedItems: 792,
    percent: 61.2,
    bytesPerSecond: 180_355_072,
    etaSeconds: 194,
    currentFileCopiedBytes: 12_130_000_000,
  }),
  progressFrame({
    completedItems: 802,
    percent: 62,
    bytesPerSecond: 209_715_200,
    etaSeconds: 188,
    currentFileCopiedBytes: 12_220_000_000,
  }),
  progressFrame({
    completedItems: 808,
    percent: 62.6,
    bytesPerSecond: 241_172_480,
    etaSeconds: 184,
    currentFileCopiedBytes: 12_235_000_000,
  }),
  activeCopy(),
]

export const expandedQueueFinalProgressEvent =
  expandedQueueProgressEvents[expandedQueueProgressEvents.length - 1]

export const collapsedQueueSnapshot: OpSnapshot[] = queueSnapshotOf(activeCopy())

export const emptyQueueSnapshot: OpSnapshot[] = []

export const expandedQueueSnapshot: OpSnapshot[] = [
  ...queueSnapshotOf(activeCopy()),
  pendingMove('op-2'),
]

export const deletingQueueProgressEvents: OpProgress[] = [
  deleteFrame({ completedItems: 8, percent: 9.5, bytesPerSecond: 42_991_616, etaSeconds: 86 }),
  deleteFrame({ completedItems: 17, percent: 20.5, bytesPerSecond: 62_914_560, etaSeconds: 69 }),
  deleteFrame({ completedItems: 28, percent: 33, bytesPerSecond: 86_507_520, etaSeconds: 56 }),
  deleteFrame({ completedItems: 37, percent: 44, bytesPerSecond: 72_351_744, etaSeconds: 48 }),
]

export const deletingQueueFinalProgressEvent =
  deletingQueueProgressEvents[deletingQueueProgressEvents.length - 1]

export const deletingQueueSnapshot: OpSnapshot[] = queueSnapshotOf(deletingQueueProgressEvents[0])

export const expandedQueueSeedSnapshot: OpSnapshot[] = [
  ...queueSnapshotOf(expandedQueueProgressEvents[0]),
  pendingMove('op-2'),
]

export const conflictQueueSnapshot: OpSnapshot[] = [
  {
    progress: activeCopy({
      status: 'conflict',
      itemNames: ['master-reel-final.mkv', 'b-roll-package.mov'],
      completedItems: 120,
      copiedBytes: bytesFor(9.6),
      progressPercent: 9.6,
      bytesPerSecond: 120_000_000,
      etaSeconds: null,
      currentFileCopiedBytes: 0,
    }),
    conflict: {
      operationId: 'op-1',
      sourcePath: 'D:\\Media\\Archives\\master-reel-final.mkv',
      destinationPath: 'E:\\Cold-Storage\\2025\\master-reel-final.mkv',
      name: 'master-reel-final.mkv',
    },
  },
]

// Regression fixture: the job card appends the top-level item name to the
// source path (e.g. `sourceDir\itemName`). Both the path and the item name
// itself need to stay readable (truncated, not overflowing) even when they
// are far longer than any realistic single path segment.
export const longPathQueueSnapshot: OpSnapshot[] = queueSnapshotOf(
  activeCopy({
    sourceDir:
      'D:\\Users\\Omega\\Documents\\Projects\\Client-Deliverables\\2025\\Q3\\Video-Production\\Raw-Footage\\Uncompressed',
    itemNames: ['Final-Master-Export-Uncompressed-ProRes-4444-Director-Approved-v12-DO-NOT-DELETE'],
    destinationDir:
      'F:\\Backups\\Archive\\2025\\Video-Production\\Client-Deliverables\\Cold-Storage\\Long-Term-Retention',
    totalItems: 1,
    completedItems: 0,
    currentFileName:
      'Final-Master-Export-Uncompressed-ProRes-4444-Director-Approved-v12-DO-NOT-DELETE.mov',
  }),
)

// Regression fixture: the queued-jobs list used to only have room for a
// single pending job below the active one before requiring a scroll. With
// several pending jobs queued up, at least 3 should be visible without
// scrolling on a normal-height window.
export const manyPendingQueueSnapshot: OpSnapshot[] = [
  ...queueSnapshotOf(activeCopy()),
  pendingMove('op-2'),
  pendingMove('op-3'),
  pendingMove('op-4'),
  pendingMove('op-5'),
  pendingMove('op-6'),
]
