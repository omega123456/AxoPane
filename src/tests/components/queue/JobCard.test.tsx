import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { JobCard } from '@/components/queue/JobCard'
import type { ComponentProps } from 'react'
import type { OpProgress } from '@/lib/types/ipc'
import {
  opProgress,
  PEAK_RATE_BYTES_PER_SECOND,
  THROUGHPUT_CHART_TEST_IDS,
} from '@/tests/utils/queue-fixtures'

type JobCardProps = ComponentProps<typeof JobCard>

const GROWING_TOTAL_STEP_MS = 500
const METRICS_REFRESH_INTERVAL_MS = 1000
const JUST_BEFORE_ANNOUNCE_THROTTLE_MS = 4999
const ANNOUNCE_THROTTLE_MS = 5000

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

function progress(overrides: Partial<OpProgress> = {}): OpProgress {
  return opProgress({ ...MEDIA_TRANSFER, ...overrides })
}

function noopHandlers() {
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

function jobCardProps(overrides: Partial<JobCardProps> = {}): JobCardProps {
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

function jobCard(overrides: Partial<JobCardProps> = {}) {
  return <JobCard {...jobCardProps(overrides)} />
}

function renderJobCard(overrides: Partial<JobCardProps> = {}) {
  return render(jobCard(overrides))
}

describe('JobCard', () => {
  it('renders the header, job total, bar, current file, rate, chart and controls', () => {
    renderJobCard({
      operation: progress({ itemNames: ['footage', 'b-roll'] }),
      throughputHistory: [
        { percent: 22, rate: 240_000_000 },
        { percent: 41, rate: 250_000_000 },
        { percent: 63, rate: PEAK_RATE_BYTES_PER_SECOND },
      ],
    })
    expect(screen.getByText('Copying 1,248 items')).toBeInTheDocument()
    expect(screen.getByText('to D:\\dst')).toBeInTheDocument()
    expect(screen.getByText('10.4 GB of 80.0 GB · about 3 min left')).toBeInTheDocument()
    expect(screen.getByText('63%')).toBeInTheDocument()
    expect(screen.getByText('master-reel-final.mkv')).toBeInTheDocument()
    expect(screen.getByText('item 813 of 1,248')).toBeInTheDocument()
    expect(screen.getByText('248.0 MB/s')).toBeInTheDocument()
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line)).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Copying 1,248 items' })).toHaveAttribute(
      'aria-valuenow',
      '63',
    )
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '63')
    expect(screen.getByRole('button', { name: /Pause/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Skip/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Cancel/ })).toBeInTheDocument()
  })

  it('prints the speed once, above the chart', () => {
    renderJobCard()
    // Only the rate line; the chart carries no speed label of its own.
    expect(screen.getAllByText(/\/s$/).map((node) => node.textContent)).toEqual(['248.0 MB/s'])
  })

  it('shows estimating until the ETA stabilizes', () => {
    renderJobCard({ operation: progress({ etaSeconds: null }) })
    expect(screen.getByText('10.4 GB of 80.0 GB · estimating…')).toBeInTheDocument()
  })

  it('says the total is still growing while the backend keeps discovering bytes', () => {
    vi.useFakeTimers()
    const { rerender } = renderJobCard()
    try {
      expect(screen.getByText('10.4 GB of 80.0 GB · about 3 min left')).toBeInTheDocument()

      // Rust grows `total_bytes` as it walks the selected folders. A total that
      // is still climbing must not be presented as final.
      act(() => {
        rerender(jobCard({ operation: progress({ totalBytes: 128_849_018_880 }) }))
      })
      act(() => {
        vi.advanceTimersByTime(GROWING_TOTAL_STEP_MS)
      })
      expect(screen.getByText('10.4 GB of 120.0 GB (still scanning)')).toBeInTheDocument()

      // Once the scan settles the total stops moving and the estimate returns.
      act(() => {
        vi.advanceTimersByTime(GROWING_TOTAL_STEP_MS)
      })
      expect(screen.getByText('10.4 GB of 120.0 GB · about 3 min left')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps showing the last current file while the backend briefly clears it between files', () => {
    const { rerender } = renderJobCard()
    expect(screen.getByText('master-reel-final.mkv')).toBeInTheDocument()
    const bar = screen.getByRole('progressbar', { name: 'Copying 1,248 items' })

    // The backend clears currentFileName for an instant between finishing one
    // file and starting the next; the block must stay mounted and keep
    // showing the last file instead of disappearing and reappearing.
    rerender(
      jobCard({
        operation: progress({
          currentFileName: null,
          currentFileCopiedBytes: 0,
          currentFileTotalBytes: 0,
        }),
      }),
    )
    expect(screen.getByText('master-reel-final.mkv')).toBeInTheDocument()
    expect(bar).toBeInTheDocument()

    rerender(jobCard({ operation: progress({ currentFileName: 'next-clip.mkv' }) }))
    expect(screen.getByText('next-clip.mkv')).toBeInTheDocument()
  })

  it('renders a Resume control when paused, and neither an estimate nor a stale rate', async () => {
    const handlers = noopHandlers()
    const user = userEvent.setup()
    renderJobCard({
      operation: progress({ status: 'paused' }),
      throughputHistory: [
        { percent: 58, rate: PEAK_RATE_BYTES_PER_SECOND },
        { percent: 63, rate: 0 },
      ],
      ...handlers,
    })
    expect(screen.getByRole('progressbar', { name: 'Copying 1,248 items' })).toHaveAttribute(
      'aria-valuenow',
      '63',
    )
    expect(screen.getByText('10.4 GB of 80.0 GB · paused')).toBeInTheDocument()
    expect(screen.getByText('—')).toBeInTheDocument()
    const resume = screen.getByRole('button', { name: /Resume/ })
    const skip = screen.getByRole('button', { name: /Skip/ })
    expect(skip).toBeEnabled()
    await user.click(skip)
    expect(handlers.onSkip).toHaveBeenCalled()
    await user.click(resume)
    expect(handlers.onResume).toHaveBeenCalled()
  })

  it('renders completed state with a dismiss control and no progress bar', async () => {
    const handlers = noopHandlers()
    const user = userEvent.setup()
    renderJobCard({
      operation: progress({ status: 'completed', progressPercent: 100, currentFileName: null }),
      throughputHistory: [
        { percent: 63, rate: PEAK_RATE_BYTES_PER_SECOND },
        { percent: 82, rate: 200_000_000 },
        { percent: 100, rate: 0 },
      ],
      ...handlers,
    })
    expect(screen.getByText('Copying complete')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar', { name: 'Copying complete' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pause/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Dismiss/ }))
    expect(handlers.onDismiss).toHaveBeenCalled()
  })

  it('renders failed state with a retry control, error message and no progress bar', async () => {
    const handlers = noopHandlers()
    const user = userEvent.setup()
    renderJobCard({
      operation: progress({ status: 'failed', errorMessage: 'disk full' }),
      throughputHistory: [
        { percent: 63, rate: PEAK_RATE_BYTES_PER_SECOND },
        { percent: 72, rate: 120_000_000 },
        { percent: 72, rate: 0 },
      ],
      ...handlers,
    })
    expect(screen.getByText('Copying failed')).toBeInTheDocument()
    expect(screen.getByText('disk full')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar', { name: 'Copying failed' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Retry/ }))
    expect(handlers.onRetry).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /Dismiss/ }))
    expect(handlers.onDismiss).toHaveBeenCalled()
  })

  it('renders cancelled state with a dismiss control, retained note box and no progress bar', async () => {
    const handlers = noopHandlers()
    const user = userEvent.setup()
    renderJobCard({
      operation: progress({ status: 'cancelled', currentFileName: null }),
      throughputHistory: [
        { percent: 63, rate: PEAK_RATE_BYTES_PER_SECOND },
        { percent: 67, rate: 190_000_000 },
        { percent: 67, rate: 0 },
      ],
      ...handlers,
    })
    expect(screen.getByText('Copying cancelled')).toBeInTheDocument()
    expect(screen.getByText(/Any completed file changes were kept/i)).toBeInTheDocument()
    expect(screen.queryByRole('progressbar', { name: 'Copying cancelled' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pause/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Cancel/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Dismiss/ }))
    expect(handlers.onDismiss).toHaveBeenCalled()
  })

  it('exposes reorder controls when reorderable', async () => {
    const onMoveUp = vi.fn()
    const onMoveDown = vi.fn()
    const user = userEvent.setup()
    renderJobCard({
      operation: progress({ status: 'pending' }),
      throughputHistory: [{ percent: 0, rate: 0 }],
      throughputPeak: 0,
      reorderable: true,
      onMoveUp: onMoveUp,
      onMoveDown: onMoveDown,
    })
    await user.click(screen.getByRole('button', { name: 'Move job up' }))
    await user.click(screen.getByRole('button', { name: 'Move job down' }))
    expect(onMoveUp).toHaveBeenCalled()
    expect(onMoveDown).toHaveBeenCalled()
  })

  it('shows where the items go, and offers the item list', () => {
    renderJobCard({
      operation: progress({
        itemNames: ['Season 01', 'poster.jpg'],
        destinationDir: 'D:\\Sorted',
        totalItems: 2,
      }),
      throughputHistory: [{ percent: 22, rate: 240_000_000 }],
      throughputPeak: 240_000_000,
    })

    expect(screen.getByText('to D:\\Sorted')).toHaveAttribute('title', 'to D:\\Sorted')
    expect(screen.getByRole('button', { name: 'Show items' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('expands the full selection when more items are queued than the line shows', async () => {
    const user = userEvent.setup()
    renderJobCard({
      operation: progress({
        itemNames: ['Season 01', 'Season 02', 'Season 03', 'Season 04', 'Season 05'],
        totalItems: 5,
        completedItems: 1,
      }),
      throughputHistory: [{ percent: 22, rate: 240_000_000 }],
      throughputPeak: 240_000_000,
    })

    expect(screen.queryByText('Season 03')).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', { name: 'Show items' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveAccessibleName('Hide items')
    const list = screen.getByRole('list')
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Season 01', 'Season 02', 'Season 03', 'Season 04', 'Season 05'])

    await user.click(toggle)
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('says how many names the backend did not send for an oversized selection', async () => {
    const user = userEvent.setup()
    renderJobCard({
      operation: progress({ itemNames: ['footage', 'b-roll'] }),
      throughputHistory: [{ percent: 22, rate: 240_000_000 }],
      throughputPeak: 240_000_000,
    })

    await user.click(screen.getByRole('button', { name: 'Show items' }))
    const list = screen.getByRole('list')
    expect(within(list).getByText('+1,246 more')).toBeInTheDocument()
  })

  it('exposes the destination and current file name via title tooltips when truncated', () => {
    renderJobCard({
      operation: progress({
        itemNames: ['b'],
        totalItems: 1,
        destinationDir: 'F:\\Download',
        currentFileName: 'server.mjs',
      }),
      throughputHistory: [{ percent: 22, rate: 240_000_000 }],
      throughputPeak: 240_000_000,
    })

    expect(screen.getByText('to F:\\Download')).toHaveAttribute('title', 'to F:\\Download')
    expect(screen.getByText('server.mjs')).toHaveAttribute('title', 'server.mjs')
  })

  it('shows a resolve action while in conflict and keeps the progress bar', async () => {
    const handlers = noopHandlers()
    const user = userEvent.setup()
    renderJobCard({
      operation: progress({ status: 'conflict' }),
      throughputHistory: [
        { percent: 33, rate: PEAK_RATE_BYTES_PER_SECOND },
        { percent: 63, rate: 0 },
      ],
      hasConflict: true,
      ...handlers,
    })
    expect(screen.getByRole('progressbar', { name: 'Copying 1,248 items' })).toHaveAttribute(
      'aria-valuenow',
      '63',
    )
    await user.click(screen.getByRole('button', { name: /Resolve conflict/ }))
    expect(handlers.onResolve).toHaveBeenCalled()
  })

  it('labels a move operation', () => {
    renderJobCard({ operation: progress({ kind: 'move' }) })
    expect(screen.getByText('Moving 1,248 items')).toBeInTheDocument()
  })

  it('counts items rather than bytes for a delete, and shows no destination', () => {
    renderJobCard({
      operation: progress({
        kind: 'delete',
        destinationDir: '',
        itemNames: ['footage', 'b-roll'],
        totalItems: 500,
        completedItems: 412,
        etaSeconds: 8,
      }),
    })
    expect(screen.getByText('Deleting 500 items')).toBeInTheDocument()
    expect(screen.getByText('footage, b-roll, +498 more')).toBeInTheDocument()
    expect(screen.getByText('412 of 500 items deleted · about 8 sec left')).toBeInTheDocument()
    expect(screen.getByText('item 413 of 500')).toBeInTheDocument()
    expect(screen.queryByText('D:\\dst')).not.toBeInTheDocument()
    // Items, not bytes: a transfer rate and a throughput curve would report
    // something the rest of the card does not.
    expect(screen.queryByText(/\/s$/)).not.toBeInTheDocument()
    expect(screen.queryByTestId(THROUGHPUT_CHART_TEST_IDS.root)).not.toBeInTheDocument()
  })

  it('labels archive operations', () => {
    const { rerender } = renderJobCard({ operation: progress({ kind: 'compress' }) })
    expect(screen.getByText('Compressing 1,248 items')).toBeInTheDocument()

    rerender(jobCard({ operation: progress({ kind: 'extract' }) }))
    expect(screen.getByText('Extracting 1,248 items')).toBeInTheDocument()
  })

  it('announces the job total and time left, throttled to five seconds', () => {
    vi.useFakeTimers()
    const { rerender, container } = renderJobCard()

    const liveRegion = container.querySelector('[aria-live="polite"]')
    try {
      expect(liveRegion).toHaveClass('sr-only')
      expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')

      act(() => {
        rerender(
          jobCard({
            operation: progress({ copiedBytes: 22_888_226_816, etaSeconds: 120 }),
            throughputHistory: [{ percent: 63, rate: 300_000_000 }],
            throughputPeak: 300_000_000,
          }),
        )
      })

      // The visible numbers are throttled too, so right after the rerender the
      // card still shows the previous values.
      expect(screen.getByText('10.4 GB of 80.0 GB · about 3 min left')).toBeInTheDocument()
      expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')

      // After the metrics refresh interval the visible card catches up…
      act(() => {
        vi.advanceTimersByTime(METRICS_REFRESH_INTERVAL_MS)
      })
      expect(screen.getByText('21.3 GB of 80.0 GB · about 2 min left')).toBeInTheDocument()
      expect(screen.getByText('286.1 MB/s')).toBeInTheDocument()
      // …but the slower 5s live region is still on the old announcement.
      expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')

      // The live region announces what the card shows, so its 5s throttle only
      // starts once the visible numbers change.
      act(() => {
        vi.advanceTimersByTime(JUST_BEFORE_ANNOUNCE_THROTTLE_MS)
      })
      expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')

      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(liveRegion).toHaveTextContent('21.3 GB of 80.0 GB, about 2 min left')
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops a pending announcement when metrics return to the current announced value before the throttle fires', () => {
    vi.useFakeTimers()
    const { rerender, container } = renderJobCard()

    const liveRegion = container.querySelector('[aria-live="polite"]')
    try {
      expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')

      act(() => {
        rerender(
          jobCard({
            operation: progress({ copiedBytes: 22_888_226_816, etaSeconds: 120 }),
            throughputHistory: [{ percent: 63, rate: 300_000_000 }],
            throughputPeak: 300_000_000,
          }),
        )
      })

      act(() => {
        rerender(jobCard())
      })

      act(() => {
        vi.advanceTimersByTime(ANNOUNCE_THROTTLE_MS)
      })
      expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')
    } finally {
      vi.useRealTimers()
    }
  })
})
