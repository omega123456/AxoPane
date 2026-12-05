import { render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { vi } from 'vitest'
import { JobCard } from '@/components/queue/JobCard'
import type { OpProgress } from '@/lib/types/ipc'
import { opProgress, PEAK_RATE_BYTES_PER_SECOND } from '@/tests/utils/queue-fixtures'

export type JobCardProps = ComponentProps<typeof JobCard>

const MEDIA_TRANSFER: Partial<OpProgress> = {
  itemNames: ['footage'],
  totalItems: 1248,
  completedItems: 812,
  totalBytes: 85_899_345_920,
  copiedBytes: 11_166_914_969,
  progressPercent: 63,
  bytesPerSecond: PEAK_RATE_BYTES_PER_SECOND,
  etaSeconds: 180,
  currentFileName: 'master-reel-final.mkv',
  currentFileCopiedBytes: 600,
  currentFileTotalBytes: 1000,
}

export function progress(overrides: Partial<OpProgress> = {}): OpProgress {
  return opProgress({ ...MEDIA_TRANSFER, ...overrides })
}

export function noopHandlers() {
  return {
    onPause: vi.fn(),
    onResume: vi.fn(),
    onCancel: vi.fn(),
    onDismiss: vi.fn(),
    onSkip: vi.fn(),
    onRetry: vi.fn(),
    onResolve: vi.fn(),
  }
}

export function jobCardProps(overrides: Partial<JobCardProps> = {}): JobCardProps {
  return {
    operation: progress(),
    throughputHistory: [{ percent: 63, rate: PEAK_RATE_BYTES_PER_SECOND }],
    throughputPeak: PEAK_RATE_BYTES_PER_SECOND,
    hasConflict: false,
    reorderable: false,
    ...noopHandlers(),
    ...overrides,
  }
}

export function jobCard(overrides: Partial<JobCardProps> = {}) {
  return <JobCard {...jobCardProps(overrides)} />
}

export function renderJobCard(overrides: Partial<JobCardProps> = {}) {
  return render(jobCard(overrides))
}
