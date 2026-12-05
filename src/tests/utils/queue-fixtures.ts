import type { OpProgress, OpSnapshot, ThroughputSample } from '@/lib/types/ipc'

export function opProgress(overrides: Partial<OpProgress> = {}): OpProgress {
  return {
    operationId: 'op-1',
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
