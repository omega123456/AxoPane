import { describe, expect, it } from 'vitest'
import {
  advancedTail,
  animationProgress,
  easeInOutCubic,
  easeOutCubic,
  interpolate,
  settledTail,
  tailForTarget,
  tailIdentity,
  tweenedSamples,
} from '@/components/queue/throughput-tween'

const FIRST = { percent: 0, rate: 10 }
const SECOND = { percent: 50, rate: 30 }
const QUARTER_PROGRESS = 0.25
const QUARTER_CUBIC_EASE = 0.0625
const HALF_PROGRESS = 0.5
const INTERPOLATION_START = 10
const INTERPOLATION_END = 30
const INTERPOLATION_MIDPOINT = 20
const TWEEN_DURATION_MS = 480
const HALF_ELAPSED_MS = 240
const OVER_DURATION_ELAPSED_MS = 960
const NEGATIVE_ELAPSED_MS = -5

describe('throughput tween', () => {
  it('eases and interpolates between endpoints', () => {
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(QUARTER_PROGRESS)).toBeCloseTo(QUARTER_CUBIC_EASE)
    expect(easeInOutCubic(1)).toBe(1)
    expect(easeOutCubic(1)).toBe(1)
    expect(interpolate(INTERPOLATION_START, INTERPOLATION_END, HALF_PROGRESS)).toBe(
      INTERPOLATION_MIDPOINT,
    )
  })

  it('clamps animation progress and snaps under reduced motion', () => {
    expect(animationProgress(HALF_ELAPSED_MS, TWEEN_DURATION_MS, false)).toBe(HALF_PROGRESS)
    expect(animationProgress(OVER_DURATION_ELAPSED_MS, TWEEN_DURATION_MS, false)).toBe(1)
    expect(animationProgress(NEGATIVE_ELAPSED_MS, TWEEN_DURATION_MS, false)).toBe(0)
    expect(animationProgress(0, TWEEN_DURATION_MS, true)).toBe(1)
  })

  it('draws an appended point in from the previous point', () => {
    const settled = settledTail([FIRST])
    expect(settled).toMatchObject({ start: null, progress: 1, identity: tailIdentity([FIRST]) })

    const appended = tailForTarget(settled, [FIRST, SECOND])
    expect(appended).toMatchObject({ start: FIRST, end: SECOND, progress: 0 })
    expect(tweenedSamples([FIRST, SECOND], appended)).toEqual([FIRST, FIRST])

    const halfway = advancedTail(appended, appended.identity, HALF_PROGRESS)
    const [, tweened] = tweenedSamples([FIRST, SECOND], halfway)
    expect(tweened.percent).toBeGreaterThan(FIRST.percent)
    expect(tweened.percent).toBeLessThan(SECOND.percent)

    const finished = advancedTail(halfway, appended.identity, 1)
    expect(finished.start).toBeNull()
    expect(tweenedSamples([FIRST, SECOND], finished)).toEqual([FIRST, SECOND])
    expect(advancedTail(halfway, 'stale', 1)).toBe(halfway)
  })

  it('renders non-append changes and empty targets straight from the target', () => {
    const shrunk = tailForTarget(settledTail([FIRST, SECOND]), [SECOND])
    expect(shrunk.start).toBeNull()
    expect(tweenedSamples([], shrunk)).toEqual([])
  })
})
