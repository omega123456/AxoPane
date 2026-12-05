import {
  clamp,
  clampPercent,
  fractionToPercent,
  percentToFraction,
  utf16ByteWeight,
  wrapIndex,
} from '@/lib/numbers'
import {
  CLAMP_CASES,
  CLAMP_PERCENT_CASES,
  FRACTION_TO_PERCENT_CASE,
  PERCENT_TO_FRACTION_CASE,
  UTF16_FOUR_ASCII_CHARS,
  WRAP_INDEX_CASES,
} from './numbers.expected'

describe('numbers', () => {
  it('clamps into an inclusive range', () => {
    for (const testCase of CLAMP_CASES) {
      expect(clamp(testCase.value, testCase.min, testCase.max)).toBe(testCase.expected)
    }
  })

  it('clamps percentages to 0–100', () => {
    for (const testCase of CLAMP_PERCENT_CASES) {
      expect(clampPercent(testCase.value)).toBe(testCase.expected)
    }
  })

  it('converts between fractions and percentages', () => {
    expect(fractionToPercent(FRACTION_TO_PERCENT_CASE.fraction)).toBe(
      FRACTION_TO_PERCENT_CASE.expected,
    )
    expect(percentToFraction(PERCENT_TO_FRACTION_CASE.percent)).toBe(
      PERCENT_TO_FRACTION_CASE.expected,
    )
  })

  it('weighs UTF-16 strings at two bytes per code unit and null at one', () => {
    expect(utf16ByteWeight(null)).toBe(1)
    expect(utf16ByteWeight(UTF16_FOUR_ASCII_CHARS.text)).toBe(UTF16_FOUR_ASCII_CHARS.expectedBytes)
  })

  it('wraps indexes past either end back into range', () => {
    for (const testCase of WRAP_INDEX_CASES) {
      expect(wrapIndex(testCase.index, testCase.length)).toBe(testCase.expected)
    }
  })
})
