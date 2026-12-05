import type { OpProgress, OpSnapshot, ThroughputSample } from '@/lib/types/ipc'

export const DEFAULT_OPERATION_ID = 'op-1'
export const PEAK_RATE_BYTES_PER_SECOND = 260_046_848

export const THROUGHPUT_CHART_TEST_IDS = {
  root: 'throughput-chart',
  area: 'throughput-chart-area',
  line: 'throughput-chart-line',
  ceiling: 'throughput-chart-ceiling',
  baseline: 'throughput-chart-baseline',
  fillExtent: 'throughput-chart-fill-extent',
  progressFill: 'throughput-chart-progress-fill',
  unfilled: 'throughput-chart-unfilled',
  track: 'throughput-chart-track',
  leadingEdge: 'throughput-chart-leading-edge',
} as const

export function opProgress(overrides: Partial<OpProgress> = {}): OpProgress {
  return {
    operationId: DEFAULT_OPERATION_ID,
    kind: 'copy',
    status: 'active',
    sourceDir: 'C:\\src',
    itemNames: ['a.txt'],
    destinationDir: 'D:\\dst',
    totalItems: 4,
    completedItems: 1,
    totalBytes: 1000,
    copiedBytes: 250,
    progressPercent: 25,
    bytesPerSecond: 100,
    etaSeconds: 12,
    currentFileName: 'a.txt',
    currentFileCopiedBytes: 50,
    currentFileTotalBytes: 100,
    errorMessage: null,
    ...overrides,
  }
}

export function queueSnapshotOf(...progressRows: OpProgress[]): OpSnapshot[] {
  return progressRows.map((progress) => ({ progress: progress, conflict: null }))
}

export function throughputSample(percent: number, rate: number): ThroughputSample {
  return { percent: percent, rate: rate }
}
