export const CLAMP_CASES = [
  { value: -5, min: 0, max: 10, expected: 0 },
  { value: 15, min: 0, max: 10, expected: 10 },
  { value: 7, min: 0, max: 10, expected: 7 },
] as const

export const CLAMP_PERCENT_CASES = [
  { value: -1, expected: 0 },
  { value: 140, expected: 100 },
  { value: 42.5, expected: 42.5 },
] as const

export const FRACTION_TO_PERCENT_CASE = { fraction: 0.25, expected: 25 }
export const PERCENT_TO_FRACTION_CASE = { percent: 125, expected: 1.25 }

export const UTF16_FOUR_ASCII_CHARS = { text: 'abcd', expectedBytes: 8 }

export const WRAP_INDEX_CASES = [
  { index: 2, length: 5, expected: 2 },
  { index: 5, length: 5, expected: 0 },
  { index: -1, length: 5, expected: 4 },
  { index: -6, length: 5, expected: 4 },
  { index: 12, length: 5, expected: 2 },
] as const
