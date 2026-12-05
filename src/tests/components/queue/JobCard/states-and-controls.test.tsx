import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { PEAK_RATE_BYTES_PER_SECOND, THROUGHPUT_CHART_TEST_IDS } from '@/tests/utils/queue-fixtures'
import { jobCard, noopHandlers, progress, renderJobCard } from './job-card-helpers'

const GROWING_TOTAL_STEP_MS = 500

describe('JobCard states and controls', () => {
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

      act(() => {
        rerender(jobCard({ operation: progress({ totalBytes: 128_849_018_880 }) }))
      })
      act(() => {
        vi.advanceTimersByTime(GROWING_TOTAL_STEP_MS)
      })
      expect(screen.getByText('10.4 GB of 120.0 GB (still scanning)')).toBeInTheDocument()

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
})
