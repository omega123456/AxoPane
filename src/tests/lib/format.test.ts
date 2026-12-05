import { describe, expect, it } from 'vitest'
import {
  countLabel,
  EMPTY_VALUE,
  formatBytes,
  formatCount,
  formatEta,
  formatItemCount,
  formatRate,
  itemNoun,
} from '@/lib/format'
import {
  FORMAT_BYTES_CASES,
  FORMAT_ETA_CASES,
  LARGE_FILE_COUNT,
  ONE_KILOBYTE_PER_SECOND,
  PLURAL_COUNT,
  SAMPLE_COUNT,
} from './format.expected'

describe('format helpers', () => {
  it('formats byte sizes with units', () => {
    for (const testCase of FORMAT_BYTES_CASES) {
      expect(formatBytes(testCase.bytes)).toBe(testCase.expected)
    }
  })

  it('formats rate per second', () => {
    expect(formatRate(ONE_KILOBYTE_PER_SECOND.bytesPerSecond)).toBe(
      ONE_KILOBYTE_PER_SECOND.expected,
    )
  })

  it('formats ETA across magnitudes', () => {
    for (const testCase of FORMAT_ETA_CASES) {
      expect(formatEta(testCase.seconds)).toBe(testCase.expected)
    }
  })

  it('formats counts with separators', () => {
    expect(formatCount(SAMPLE_COUNT)).toBe('1,248')
  })
})

describe('item counts', () => {
  it('uses the singular noun only for exactly one item', () => {
    expect(itemNoun(1)).toBe('item')
    expect(itemNoun(0)).toBe('items')
    expect(itemNoun(PLURAL_COUNT)).toBe('items')
  })

  it('formats a count with thousands separators and its noun', () => {
    expect(formatItemCount(1)).toBe('1 item')
    expect(formatItemCount(SAMPLE_COUNT)).toBe('1,248 items')
  })

  it('labels any count with its noun, pluralised unless it is exactly one', () => {
    expect(countLabel(1, 'folder')).toBe('1 folder')
    expect(countLabel(0, 'file')).toBe('0 files')
    expect(countLabel(LARGE_FILE_COUNT, 'file')).toBe('4,193,422 files')
  })

  it('shows an em dash for an empty value', () => {
    expect(EMPTY_VALUE).toBe('—')
  })
})
