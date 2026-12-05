import { throughputSample } from '@/tests/utils/queue-fixtures'

export const STEADY_SAMPLES = [
  throughputSample(20, 250),
  throughputSample(40, 250),
  throughputSample(60, 250),
]

export const FILLED_SURFACE_PROPS = {
  samples: [
    throughputSample(12, 120),
    throughputSample(36, 220),
    throughputSample(64, 180),
    throughputSample(81, 260),
  ],
  currentPercent: 81,
  peakRate: 260,
}

export const SINGLE_SAMPLE_PROPS = {
  samples: [throughputSample(18, 140)],
  currentPercent: 18,
  peakRate: 140,
}

export const TWO_SAMPLE_PROPS = {
  samples: [throughputSample(0.4, 140), throughputSample(1.1, 180)],
  currentPercent: 1.1,
  peakRate: 180,
}

export const FLATLINE_PROPS = {
  samples: [throughputSample(15, 160), throughputSample(48, 210), throughputSample(77, 0)],
  currentPercent: 77,
  peakRate: 210,
}

export const LATE_HISTORY_PROPS = {
  samples: [throughputSample(55, 140), throughputSample(60, 220), throughputSample(63, 260)],
  currentPercent: 63,
  peakRate: 260,
}

export const LAGGING_TRACE_SAMPLES = [
  throughputSample(20, 100),
  throughputSample(40, 180),
  throughputSample(58, 220),
]

export const LAGGING_TRACE_INITIAL_PERCENT = 58
export const LAGGING_TRACE_NEXT_PERCENT = 63
export const LAGGING_TRACE_PEAK_RATE = 220

export const SCALE_BAND_PERCENT = 60
export const SCALE_BAND_BASE_PEAK = 1000
export const SCALE_BAND_SMALL_INCREASE_PEAK = 1100
export const SCALE_BAND_HIGHER_PEAK = 2000

export const RESHAPE_INITIAL_SAMPLES = [
  throughputSample(20, 150),
  throughputSample(40, 180),
  throughputSample(60, 210),
]
export const RESHAPE_NEXT_SAMPLES = [
  throughputSample(20, 150),
  throughputSample(40, 260),
  throughputSample(70, 420),
]
export const RESHAPE_NEXT_PERCENT = 70

export const OVER_CEILING_PROPS = {
  samples: [throughputSample(20, 250), throughputSample(40, 250), throughputSample(60, 4000)],
  currentPercent: 60,
  peakRate: 1000,
}

export const STALLED_SINGLE_POINT_PROPS = {
  samples: [throughputSample(55, 0)],
  currentPercent: 55,
  peakRate: 0,
}

export const APPEND_INITIAL_SAMPLES = [
  throughputSample(10, 400),
  throughputSample(20, 800),
  throughputSample(30, 1200),
]
export const APPEND_NEXT_SAMPLES = [...APPEND_INITIAL_SAMPLES, throughputSample(40, 1600)]
export const APPEND_INITIAL_PERCENT = 30
export const APPEND_NEXT_PERCENT = 40
export const APPEND_PEAK_RATE = 10_000

export const PROGRESS_EASE_MID_MS = 240
export const PROGRESS_EASE_SETTLED_MS = 480
export const SCALE_TWEEN_MID_MS = 450
export const SCALE_TWEEN_SETTLED_MS = 900
export const TAIL_EASE_MID_MS = 130
