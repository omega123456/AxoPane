import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, onTestFinished } from 'vitest'
import { ThroughputChart } from '@/components/queue/ThroughputChart'
import { throughputSample } from '@/tests/utils/queue-fixtures'
import { installFakeAnimationClock } from '@/tests/utils/timers'

const STEADY_SAMPLES = [
  throughputSample(20, 250),
  throughputSample(40, 250),
  throughputSample(60, 250),
]

describe('ThroughputChart', () => {
  it('renders a filled progress surface with area, line, ceiling and leading edge', () => {
    render(
      <ThroughputChart
        samples={[
          throughputSample(12, 120),
          throughputSample(36, 220),
          throughputSample(64, 180),
          throughputSample(81, 260),
        ]}
        currentPercent={81}
        peakRate={260}
      />,
    )

    const svg = document.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('throughput-chart-area')).toBeInTheDocument()
    expect(screen.getByTestId('throughput-chart-line')).toBeInTheDocument()
    expect(screen.getByTestId('throughput-chart-ceiling')).toBeInTheDocument()
    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).not.toContain('C')
    expect(screen.getByTestId('throughput-chart-fill-extent')).toHaveAttribute('width', '81')
    expect(screen.getByTestId('throughput-chart-progress-fill')).toHaveAttribute('width', '81')
    expect(screen.getByTestId('throughput-chart-unfilled')).toHaveAttribute('x', '81')
    expect(screen.getByTestId('throughput-chart-unfilled')).toHaveAttribute('width', '19')
    expect(screen.getByTestId('throughput-chart-track')).toHaveAttribute('x1', '0')
    expect(screen.getByTestId('throughput-chart-leading-edge').style.left).toBe('81%')
  })

  it('renders a baseline and leading edge without line or area when only one sample exists', () => {
    render(
      <ThroughputChart samples={[throughputSample(18, 140)]} currentPercent={18} peakRate={140} />,
    )

    expect(screen.getByTestId('throughput-chart-baseline')).toBeInTheDocument()
    expect(screen.queryByTestId('throughput-chart-area')).not.toBeInTheDocument()
    expect(screen.queryByTestId('throughput-chart-line')).not.toBeInTheDocument()
    expect(screen.getByTestId('throughput-chart-leading-edge').style.left).toBe('18%')
  })

  it('draws the trace from just two committed samples so a huge copy shows a line early', () => {
    render(
      <ThroughputChart
        samples={[throughputSample(0.4, 140), throughputSample(1.1, 180)]}
        currentPercent={1.1}
        peakRate={180}
      />,
    )

    expect(screen.getByTestId('throughput-chart-line')).toBeInTheDocument()
    expect(screen.getByTestId('throughput-chart-area')).toBeInTheDocument()
    // Anchored to the left edge so the early sliver still reads as a real trace.
    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).toContain('0,')
  })

  it('flatlines the leading edge when the current rate is zero', () => {
    render(
      <ThroughputChart
        samples={[throughputSample(15, 160), throughputSample(48, 210), throughputSample(77, 0)]}
        currentPercent={77}
        peakRate={210}
      />,
    )

    const line = screen.getByTestId('throughput-chart-line')
    expect(line.getAttribute('d')).toContain('77,46')
    expect(screen.getByTestId('throughput-chart-leading-edge').style.left).toBe('77%')
  })

  it('anchors the chart to the left edge so late history still reads as determinate progress', () => {
    render(
      <ThroughputChart
        samples={[throughputSample(55, 140), throughputSample(60, 220), throughputSample(63, 260)]}
        currentPercent={63}
        peakRate={260}
      />,
    )

    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).toContain('0,')
    expect(screen.getByTestId('throughput-chart-fill-extent')).toHaveAttribute('width', '63')
  })

  it('uses the current percent as the fill extent even when the latest sample percent lags behind', () => {
    render(
      <ThroughputChart
        samples={[throughputSample(20, 100), throughputSample(40, 180), throughputSample(58, 220)]}
        currentPercent={63}
        peakRate={220}
      />,
    )

    expect(screen.getByTestId('throughput-chart-fill-extent')).toHaveAttribute('width', '63')
    expect(screen.getByTestId('throughput-chart-leading-edge').style.left).toBe('63%')
    const linePath = screen.getByTestId('throughput-chart-line').getAttribute('d')
    expect(linePath).toContain('L58,')
    expect(linePath).not.toContain('L63,')
  })

  it('eases the progress edge toward the new percent without inventing a speed trace point', () => {
    const clock = installFakeAnimationClock()
    onTestFinished(clock.restore)
    const steadySamples = [
      throughputSample(20, 100),
      throughputSample(40, 180),
      throughputSample(58, 220),
    ]

    const { rerender } = render(
      <ThroughputChart samples={steadySamples} currentPercent={58} peakRate={220} />,
    )
    const firstLine = screen.getByTestId('throughput-chart-line').getAttribute('d')
    expect(screen.getByTestId('throughput-chart-fill-extent')).toHaveAttribute('width', '58')

    act(() => {
      rerender(<ThroughputChart samples={steadySamples} currentPercent={63} peakRate={220} />)
    })

    // The trace geometry is unchanged (no invented point) and the edge has not
    // teleported to 63 — it still sits at 58 until the ease runs.
    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).toBe(firstLine)
    expect(screen.getByTestId('throughput-chart-fill-extent')).toHaveAttribute('width', '58')

    // Part-way through the ease the fill is between the old and new percent.
    act(() => {
      clock.advanceTo(240)
    })
    const midWidth = Number(
      screen.getByTestId('throughput-chart-fill-extent').getAttribute('width'),
    )
    expect(midWidth).toBeGreaterThan(58)
    expect(midWidth).toBeLessThan(63)

    // Settled: the edge lands exactly on the new percent, trace still unchanged.
    act(() => {
      clock.advanceTo(480)
    })
    expect(screen.getByTestId('throughput-chart-fill-extent')).toHaveAttribute('width', '63')
    expect(screen.getByTestId('throughput-chart-leading-edge').style.left).toBe('63%')
    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).toBe(firstLine)
  })

  it('keeps the same scale band for small peak increases', () => {
    const { rerender } = render(
      <ThroughputChart samples={STEADY_SAMPLES} currentPercent={60} peakRate={1000} />,
    )
    const firstLine = screen.getByTestId('throughput-chart-line').getAttribute('d')

    // 1100 B/s is a real new high, but it still fits in the 1.6 KB/s band; the
    // chart should not compress just because the peak nudged upward.
    rerender(<ThroughputChart samples={STEADY_SAMPLES} currentPercent={60} peakRate={1100} />)
    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).toBe(firstLine)
  })

  it('animates into a higher scale band when the peak meaningfully outgrows the old one', () => {
    const clock = installFakeAnimationClock()
    onTestFinished(clock.restore)

    const { rerender } = render(
      <ThroughputChart samples={STEADY_SAMPLES} currentPercent={60} peakRate={1000} />,
    )
    const firstLine = screen.getByTestId('throughput-chart-line').getAttribute('d')

    act(() => {
      rerender(<ThroughputChart samples={STEADY_SAMPLES} currentPercent={60} peakRate={2000} />)
    })
    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).toBe(firstLine)
    expect(screen.getByTestId('throughput-chart')).toHaveAttribute('data-scale-settled', 'false')

    act(() => {
      clock.advanceTo(450)
    })
    const midLine = screen.getByTestId('throughput-chart-line').getAttribute('d')
    expect(midLine).not.toBe(firstLine)

    act(() => {
      clock.advanceTo(900)
    })
    const finalLine = screen.getByTestId('throughput-chart-line').getAttribute('d')
    expect(finalLine).not.toBe(firstLine)
    expect(finalLine).not.toBe(midLine)
    expect(screen.getByTestId('throughput-chart')).toHaveAttribute('data-scale-settled', 'true')
  })

  it('renders sample changes immediately while easing the progress edge', () => {
    const clock = installFakeAnimationClock()
    onTestFinished(clock.restore)
    const initialSamples = [
      throughputSample(20, 150),
      throughputSample(40, 180),
      throughputSample(60, 210),
    ]
    const nextSamples = [
      throughputSample(20, 150),
      throughputSample(40, 260),
      throughputSample(70, 420),
    ]

    const { rerender } = render(
      <ThroughputChart samples={initialSamples} currentPercent={60} peakRate={1000} />,
    )
    const firstLine = screen.getByTestId('throughput-chart-line').getAttribute('d')
    expect(screen.getByTestId('throughput-chart-fill-extent')).toHaveAttribute('width', '60')

    act(() => {
      rerender(<ThroughputChart samples={nextSamples} currentPercent={70} peakRate={1100} />)
    })

    // The reshaped trace appears at once (no multi-frame tween drags it around),
    // while the progress edge has not yet jumped — it eases from 60 toward 70.
    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).not.toBe(firstLine)
    expect(screen.getByTestId('throughput-chart-fill-extent')).toHaveAttribute('width', '60')

    act(() => {
      clock.advanceTo(480)
    })
    expect(screen.getByTestId('throughput-chart-fill-extent')).toHaveAttribute('width', '70')
    expect(screen.getByTestId('throughput-chart')).toHaveAttribute('data-scale-settled', 'true')
  })

  it('pegs a reading above the frozen ceiling at the top instead of rescaling', () => {
    render(
      <ThroughputChart
        samples={[throughputSample(20, 250), throughputSample(40, 250), throughputSample(60, 4000)]}
        currentPercent={60}
        peakRate={1000}
      />,
    )

    // 4000 > the frozen ceiling (1000): the line clamps to the top band rather
    // than forcing the scale to grow this render.
    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).toContain(',8')
  })

  it('renders a stalled single-point chart at the baseline', () => {
    render(<ThroughputChart samples={[throughputSample(55, 0)]} currentPercent={55} peakRate={0} />)

    expect(screen.getByTestId('throughput-chart-baseline')).toBeInTheDocument()
    expect(screen.getByTestId('throughput-chart-leading-edge').style.left).toBe('55%')
  })

  it('eases a newly committed point in from the previous point over an append', () => {
    const clock = installFakeAnimationClock()
    onTestFinished(clock.restore)
    const initial = [
      throughputSample(10, 400),
      throughputSample(20, 800),
      throughputSample(30, 1200),
    ]

    const { rerender } = render(
      <ThroughputChart samples={initial} currentPercent={30} peakRate={10000} />,
    )

    // A new committed point appends (same scale band, so only the tail moves).
    act(() => {
      rerender(
        <ThroughputChart
          samples={[...initial, throughputSample(40, 1600)]}
          currentPercent={40}
          peakRate={10000}
        />,
      )
    })

    // The new tail starts collapsed onto the previous point — it has not popped
    // out to 40% yet — and the chart reports itself as still animating.
    const startD = screen.getByTestId('throughput-chart-line').getAttribute('d')
    expect(startD).not.toContain('40,')
    expect(screen.getByTestId('throughput-chart')).toHaveAttribute('data-scale-settled', 'false')

    // Part-way through, the tail has advanced but has not reached the endpoint.
    act(() => {
      clock.advanceTo(130)
    })
    const midD = screen.getByTestId('throughput-chart-line').getAttribute('d')
    expect(midD).not.toBe(startD)
    expect(midD).not.toContain('40,')
    expect(screen.getByTestId('throughput-chart')).toHaveAttribute('data-scale-settled', 'false')

    // Completed: the tail lands on the committed point and the chart settles.
    act(() => {
      clock.advanceTo(480)
    })
    expect(screen.getByTestId('throughput-chart-line').getAttribute('d')).toContain('40,')
    expect(screen.getByTestId('throughput-chart')).toHaveAttribute('data-scale-settled', 'true')
  })
})
