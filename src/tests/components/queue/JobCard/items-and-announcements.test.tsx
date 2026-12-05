import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { PEAK_RATE_BYTES_PER_SECOND, THROUGHPUT_CHART_TEST_IDS } from '@/tests/utils/queue-fixtures'
import { jobCard, noopHandlers, progress, renderJobCard } from './job-card-helpers'

const METRICS_REFRESH_INTERVAL_MS = 1000
const JUST_BEFORE_ANNOUNCE_THROTTLE_MS = 4999
const ANNOUNCE_THROTTLE_MS = 5000

function updatedMetricsCard() {
  return jobCard({
    operation: progress({ copiedBytes: 22_888_226_816, etaSeconds: 120 }),
    throughputHistory: [{ percent: 63, rate: 300_000_000 }],
    throughputPeak: 300_000_000,
  })
}

function useFakeTimersForThisTest() {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

function advanceTimers(milliseconds: number) {
  act(() => {
    vi.advanceTimersByTime(milliseconds)
  })
}

describe('JobCard items, kinds, and announcements', () => {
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
    expect(screen.queryByText(/\/s$/)).not.toBeInTheDocument()
    expect(screen.queryByTestId(THROUGHPUT_CHART_TEST_IDS.root)).not.toBeInTheDocument()
  })

  it('labels archive operations', () => {
    const { rerender } = renderJobCard({ operation: progress({ kind: 'compress' }) })
    expect(screen.getByText('Compressing 1,248 items')).toBeInTheDocument()

    rerender(jobCard({ operation: progress({ kind: 'extract' }) }))
    expect(screen.getByText('Extracting 1,248 items')).toBeInTheDocument()
  })

  it('updates visible numbers after the metrics refresh interval', () => {
    useFakeTimersForThisTest()
    const { rerender, container } = renderJobCard()
    const liveRegion = container.querySelector('[aria-live="polite"]')

    expect(liveRegion).toHaveClass('sr-only')
    expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')

    act(() => rerender(updatedMetricsCard()))
    expect(screen.getByText('10.4 GB of 80.0 GB · about 3 min left')).toBeInTheDocument()
    expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')

    advanceTimers(METRICS_REFRESH_INTERVAL_MS)
    expect(screen.getByText('21.3 GB of 80.0 GB · about 2 min left')).toBeInTheDocument()
    expect(screen.getByText('286.1 MB/s')).toBeInTheDocument()
    expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')
  })

  it('throttles live-region announcements to five seconds after visible numbers change', () => {
    useFakeTimersForThisTest()
    const { rerender, container } = renderJobCard()
    const liveRegion = container.querySelector('[aria-live="polite"]')

    act(() => rerender(updatedMetricsCard()))
    advanceTimers(METRICS_REFRESH_INTERVAL_MS)
    advanceTimers(JUST_BEFORE_ANNOUNCE_THROTTLE_MS)
    expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')

    advanceTimers(1)
    expect(liveRegion).toHaveTextContent('21.3 GB of 80.0 GB, about 2 min left')
  })

  it('drops a pending announcement when metrics return to the current announced value before the throttle fires', () => {
    useFakeTimersForThisTest()
    const { rerender, container } = renderJobCard()
    const liveRegion = container.querySelector('[aria-live="polite"]')

    expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')

    act(() => rerender(updatedMetricsCard()))
    act(() => rerender(jobCard()))
    advanceTimers(ANNOUNCE_THROTTLE_MS)

    expect(liveRegion).toHaveTextContent('10.4 GB of 80.0 GB, about 3 min left')
  })
})
