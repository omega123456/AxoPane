import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, onTestFinished } from 'vitest'
import { ThroughputChart } from '@/components/queue/ThroughputChart'
import { THROUGHPUT_CHART_TEST_IDS } from '@/tests/utils/queue-fixtures'
import { installFakeAnimationClock } from '@/tests/utils/timers'
import {
  APPEND_INITIAL_PERCENT,
  APPEND_INITIAL_SAMPLES,
  APPEND_NEXT_PERCENT,
  APPEND_NEXT_SAMPLES,
  APPEND_PEAK_RATE,
  FILLED_SURFACE_PROPS,
  FLATLINE_PROPS,
  LAGGING_TRACE_INITIAL_PERCENT,
  LAGGING_TRACE_NEXT_PERCENT,
  LAGGING_TRACE_PEAK_RATE,
  LAGGING_TRACE_SAMPLES,
  LATE_HISTORY_PROPS,
  OVER_CEILING_PROPS,
  PROGRESS_EASE_MID_MS,
  PROGRESS_EASE_SETTLED_MS,
  RESHAPE_INITIAL_SAMPLES,
  RESHAPE_NEXT_PERCENT,
  RESHAPE_NEXT_SAMPLES,
  SCALE_BAND_BASE_PEAK,
  SCALE_BAND_HIGHER_PEAK,
  SCALE_BAND_PERCENT,
  SCALE_BAND_SMALL_INCREASE_PEAK,
  SCALE_TWEEN_MID_MS,
  SCALE_TWEEN_SETTLED_MS,
  SINGLE_SAMPLE_PROPS,
  STALLED_SINGLE_POINT_PROPS,
  STEADY_SAMPLES,
  TAIL_EASE_MID_MS,
  TWO_SAMPLE_PROPS,
} from './ThroughputChart.fixtures'

describe('ThroughputChart', () => {
  it('renders a filled progress surface with area, line, ceiling and leading edge', () => {
    render(<ThroughputChart {...FILLED_SURFACE_PROPS} />)

    const svg = document.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.area)).toBeInTheDocument()
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line)).toBeInTheDocument()
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.ceiling)).toBeInTheDocument()
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).not.toContain('C')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '81')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.progressFill)).toHaveAttribute(
      'width',
      '81',
    )
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.unfilled)).toHaveAttribute('x', '81')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.unfilled)).toHaveAttribute('width', '19')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.track)).toHaveAttribute('x1', '0')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.leadingEdge).style.left).toBe('81%')
  })

  it('renders a baseline and leading edge without line or area when only one sample exists', () => {
    render(<ThroughputChart {...SINGLE_SAMPLE_PROPS} />)

    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.baseline)).toBeInTheDocument()
    expect(screen.queryByTestId(THROUGHPUT_CHART_TEST_IDS.area)).not.toBeInTheDocument()
    expect(screen.queryByTestId(THROUGHPUT_CHART_TEST_IDS.line)).not.toBeInTheDocument()
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.leadingEdge).style.left).toBe('18%')
  })

  it('draws a left-anchored trace from just two committed samples so a huge copy shows a line early', () => {
    render(<ThroughputChart {...TWO_SAMPLE_PROPS} />)

    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line)).toBeInTheDocument()
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.area)).toBeInTheDocument()
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).toContain('0,')
  })

  it('flatlines the leading edge when the current rate is zero', () => {
    render(<ThroughputChart {...FLATLINE_PROPS} />)

    const line = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line)
    expect(line.getAttribute('d')).toContain('77,46')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.leadingEdge).style.left).toBe('77%')
  })

  it('anchors the chart to the left edge so late history still reads as determinate progress', () => {
    render(<ThroughputChart {...LATE_HISTORY_PROPS} />)

    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).toContain('0,')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '63')
  })

  it('uses the current percent as the fill extent even when the latest sample percent lags behind', () => {
    render(
      <ThroughputChart
        samples={LAGGING_TRACE_SAMPLES}
        currentPercent={LAGGING_TRACE_NEXT_PERCENT}
        peakRate={LAGGING_TRACE_PEAK_RATE}
      />,
    )

    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '63')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.leadingEdge).style.left).toBe('63%')
    const linePath = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')
    expect(linePath).toContain('L58,')
    expect(linePath).not.toContain('L63,')
  })

  it('eases the progress edge toward the new percent without inventing a speed trace point', () => {
    const clock = installFakeAnimationClock()
    onTestFinished(clock.restore)

    const { rerender } = render(
      <ThroughputChart
        samples={LAGGING_TRACE_SAMPLES}
        currentPercent={LAGGING_TRACE_INITIAL_PERCENT}
        peakRate={LAGGING_TRACE_PEAK_RATE}
      />,
    )
    const firstLine = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '58')

    act(() => {
      rerender(
        <ThroughputChart
          samples={LAGGING_TRACE_SAMPLES}
          currentPercent={LAGGING_TRACE_NEXT_PERCENT}
          peakRate={LAGGING_TRACE_PEAK_RATE}
        />,
      )
    })

    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).toBe(firstLine)
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '58')

    act(() => {
      clock.advanceTo(PROGRESS_EASE_MID_MS)
    })
    const midWidth = Number(
      screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent).getAttribute('width'),
    )
    expect(midWidth).toBeGreaterThan(LAGGING_TRACE_INITIAL_PERCENT)
    expect(midWidth).toBeLessThan(LAGGING_TRACE_NEXT_PERCENT)

    act(() => {
      clock.advanceTo(PROGRESS_EASE_SETTLED_MS)
    })
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '63')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.leadingEdge).style.left).toBe('63%')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).toBe(firstLine)
  })

  it('keeps the same scale band for small peak increases', () => {
    const { rerender } = render(
      <ThroughputChart
        samples={STEADY_SAMPLES}
        currentPercent={SCALE_BAND_PERCENT}
        peakRate={SCALE_BAND_BASE_PEAK}
      />,
    )
    const firstLine = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')

    rerender(
      <ThroughputChart
        samples={STEADY_SAMPLES}
        currentPercent={SCALE_BAND_PERCENT}
        peakRate={SCALE_BAND_SMALL_INCREASE_PEAK}
      />,
    )
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).toBe(firstLine)
  })

  it('animates into a higher scale band when the peak meaningfully outgrows the old one', () => {
    const clock = installFakeAnimationClock()
    onTestFinished(clock.restore)

    const { rerender } = render(
      <ThroughputChart
        samples={STEADY_SAMPLES}
        currentPercent={SCALE_BAND_PERCENT}
        peakRate={SCALE_BAND_BASE_PEAK}
      />,
    )
    const firstLine = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')

    act(() => {
      rerender(
        <ThroughputChart
          samples={STEADY_SAMPLES}
          currentPercent={SCALE_BAND_PERCENT}
          peakRate={SCALE_BAND_HIGHER_PEAK}
        />,
      )
    })
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).toBe(firstLine)
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.root)).toHaveAttribute(
      'data-scale-settled',
      'false',
    )

    act(() => {
      clock.advanceTo(SCALE_TWEEN_MID_MS)
    })
    const midLine = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')
    expect(midLine).not.toBe(firstLine)

    act(() => {
      clock.advanceTo(SCALE_TWEEN_SETTLED_MS)
    })
    const finalLine = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')
    expect(finalLine).not.toBe(firstLine)
    expect(finalLine).not.toBe(midLine)
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.root)).toHaveAttribute(
      'data-scale-settled',
      'true',
    )
  })

  it('renders sample changes immediately while easing the progress edge', () => {
    const clock = installFakeAnimationClock()
    onTestFinished(clock.restore)

    const { rerender } = render(
      <ThroughputChart
        samples={RESHAPE_INITIAL_SAMPLES}
        currentPercent={SCALE_BAND_PERCENT}
        peakRate={SCALE_BAND_BASE_PEAK}
      />,
    )
    const firstLine = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '60')

    act(() => {
      rerender(
        <ThroughputChart
          samples={RESHAPE_NEXT_SAMPLES}
          currentPercent={RESHAPE_NEXT_PERCENT}
          peakRate={SCALE_BAND_SMALL_INCREASE_PEAK}
        />,
      )
    })

    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).not.toBe(firstLine)
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '60')

    act(() => {
      clock.advanceTo(PROGRESS_EASE_SETTLED_MS)
    })
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.fillExtent)).toHaveAttribute('width', '70')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.root)).toHaveAttribute(
      'data-scale-settled',
      'true',
    )
  })

  it('pegs a reading above the frozen ceiling at the top instead of rescaling', () => {
    render(<ThroughputChart {...OVER_CEILING_PROPS} />)

    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).toContain(',8')
  })

  it('renders a stalled single-point chart at the baseline', () => {
    render(<ThroughputChart {...STALLED_SINGLE_POINT_PROPS} />)

    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.baseline)).toBeInTheDocument()
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.leadingEdge).style.left).toBe('55%')
  })

  it('eases a newly committed point in from the previous point over an append', () => {
    const clock = installFakeAnimationClock()
    onTestFinished(clock.restore)

    const { rerender } = render(
      <ThroughputChart
        samples={APPEND_INITIAL_SAMPLES}
        currentPercent={APPEND_INITIAL_PERCENT}
        peakRate={APPEND_PEAK_RATE}
      />,
    )

    act(() => {
      rerender(
        <ThroughputChart
          samples={APPEND_NEXT_SAMPLES}
          currentPercent={APPEND_NEXT_PERCENT}
          peakRate={APPEND_PEAK_RATE}
        />,
      )
    })

    const startLinePath = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')
    expect(startLinePath).not.toContain('40,')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.root)).toHaveAttribute(
      'data-scale-settled',
      'false',
    )

    act(() => {
      clock.advanceTo(TAIL_EASE_MID_MS)
    })
    const midLinePath = screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')
    expect(midLinePath).not.toBe(startLinePath)
    expect(midLinePath).not.toContain('40,')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.root)).toHaveAttribute(
      'data-scale-settled',
      'false',
    )

    act(() => {
      clock.advanceTo(PROGRESS_EASE_SETTLED_MS)
    })
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.line).getAttribute('d')).toContain('40,')
    expect(screen.getByTestId(THROUGHPUT_CHART_TEST_IDS.root)).toHaveAttribute(
      'data-scale-settled',
      'true',
    )
  })
})
