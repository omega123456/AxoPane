import type { ConflictInfo, OpProgress } from '@/lib/types/ipc'
import { THROUGHPUT_EMA_FACTOR } from '@/stores/queue/throughput'
import { DEFAULT_OPERATION_ID, throughputSample } from '@/tests/utils/queue-fixtures'

export const OPERATION_ID = DEFAULT_OPERATION_ID
export const SECOND_OPERATION_ID = 'op-2'
export const DELETE_OPERATION_ID = 'delete-1'

export function queueProgress(overrides: Partial<OpProgress> = {}): OpProgress {
  return {
    operationId: OPERATION_ID,
    kind: 'copy',
    status: 'active',
    sourceDir: 'C:\\src',
    itemNames: ['a.txt'],
    destinationDir: 'D:\\dst',
    totalItems: 10,
    completedItems: 4,
    totalBytes: 1000,
    copiedBytes: 400,
    progressPercent: 40,
    bytesPerSecond: 100,
    etaSeconds: 6,
    currentFileName: 'a.txt',
    currentFileCopiedBytes: 50,
    currentFileTotalBytes: 100,
    errorMessage: null,
    ...overrides,
  }
}

export function deleteProgress(overrides: Partial<OpProgress>): OpProgress {
  return queueProgress({
    operationId: DELETE_OPERATION_ID,
    kind: 'delete',
    itemNames: ['folder'],
    totalItems: 1,
    totalBytes: 100,
    currentFileName: null,
    currentFileCopiedBytes: 0,
    currentFileTotalBytes: 0,
    ...overrides,
  })
}

export function conflictFor(id: string): ConflictInfo {
  return {
    operationId: id,
    sourcePath: `C:\\src\\${id}.txt`,
    destinationPath: `D:\\dst\\${id}.txt`,
    name: `${id}.txt`,
  }
}

function smoothedRate(previousRate: number, readingRate: number): number {
  return previousRate + (readingRate - previousRate) * THROUGHPUT_EMA_FACTOR
}

export const INITIAL_SAMPLE = throughputSample(40, 100)
export const INITIAL_PEAK = 100

export const BUCKET_ADVANCE_FIRST = queueProgress({ operationId: OPERATION_ID, copiedBytes: 100 })
export const BUCKET_ADVANCE_SECOND = queueProgress({
  operationId: OPERATION_ID,
  copiedBytes: 900,
  progressPercent: 90,
  bytesPerSecond: 300,
})
const BUCKET_ADVANCE_SMOOTHED_RATE = smoothedRate(100, 300)
export const BUCKET_ADVANCE_HISTORY = [
  throughputSample(40, 100),
  throughputSample(90, BUCKET_ADVANCE_SMOOTHED_RATE),
]
export const BUCKET_ADVANCE_PEAK = BUCKET_ADVANCE_SMOOTHED_RATE
export const BUCKET_ADVANCE_COPIED_BYTES = 900

export const RATCHET_INITIAL = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 40,
  bytesPerSecond: 100,
})
export const RATCHET_BURST = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 60,
  copiedBytes: 600,
  bytesPerSecond: 600,
})
export const RATCHET_STALL = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 60,
  copiedBytes: 600,
  bytesPerSecond: 0,
})
const RATCHET_BURST_SMOOTHED_RATE = smoothedRate(100, 600)
export const RATCHET_PEAK = RATCHET_BURST_SMOOTHED_RATE
export const RATCHET_LAST_SAMPLE = throughputSample(60, RATCHET_BURST_SMOOTHED_RATE)

export const HOLD_INITIAL = queueProgress({ operationId: OPERATION_ID, progressPercent: 40 })
export const HOLD_SAME_BUCKET = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 40,
  bytesPerSecond: 200,
})
export const HOLD_NEXT_BUCKET = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 60,
  bytesPerSecond: 200,
})
const HOLD_CARRIED_SMOOTHED_RATE = smoothedRate(100, 200)
export const HOLD_COMMITTED_HISTORY = [
  throughputSample(40, 100),
  throughputSample(60, HOLD_CARRIED_SMOOTHED_RATE),
]

export const REGRESS_FIRST = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 40,
  copiedBytes: 400,
  completedItems: 4,
})
export const REGRESS_SECOND = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 70,
  copiedBytes: 700,
  completedItems: 7,
})
export const REGRESS_RESET = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 12,
  copiedBytes: 120,
  completedItems: 1,
  bytesPerSecond: 90,
})
export const REGRESS_HISTORY = [throughputSample(12, 90)]
export const REGRESS_PEAK = 90

export const DELETE_PROGRESS_STEPS = [
  deleteProgress({
    completedItems: 0,
    copiedBytes: 0,
    progressPercent: 0,
    bytesPerSecond: 0,
  }),
  deleteProgress({
    completedItems: 0,
    copiedBytes: 40,
    progressPercent: 40,
    bytesPerSecond: 400,
  }),
  deleteProgress({
    completedItems: 1,
    copiedBytes: 100,
    progressPercent: 100,
    bytesPerSecond: 100,
  }),
]
export const DELETE_EXPECTED_HISTORY = [
  throughputSample(0, 0),
  throughputSample(40, 100),
  throughputSample(100, 100),
]

export const HYDRATE_PRESERVE_SECOND = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 70,
  bytesPerSecond: 200,
})
export const HYDRATE_PRESERVE_SNAPSHOT = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 75,
  bytesPerSecond: 150,
})

export const THOUSAND_STEPS_PROGRESS = Array.from({ length: 1001 }, (_, index) =>
  queueProgress({
    operationId: OPERATION_ID,
    progressPercent: index / 10,
    copiedBytes: index,
    completedItems: index,
    bytesPerSecond: 200,
  }),
)

export const FROZEN_BUCKET_FIRST = { percent: 5, rate: 100 }
export const FROZEN_BUCKET_SECOND = { percent: 10, rate: 500 }
export const FROZEN_BUCKET_SAME_A = { percent: 10.01, rate: 999 }
export const FROZEN_BUCKET_SAME_B = { percent: 10.02, rate: 999 }
export const FROZEN_BUCKET_EXPECTED_HISTORY = [throughputSample(5, 100), throughputSample(10, 200)]

export const RETRY_ADVANCED_PROGRESS = queueProgress({
  operationId: OPERATION_ID,
  progressPercent: 85,
  copiedBytes: 850,
  completedItems: 8,
})
