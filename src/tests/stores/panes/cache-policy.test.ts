import { describe, expect, it } from 'vitest'
import {
  ICON_NEGATIVE_TTL_MS,
  MAX_ICON_CACHE_BYTES,
  MAX_ICON_CACHE_ENTRIES,
  MAX_SIZE_CACHE_ENTRIES,
  pruneIconCache,
  pruneSizeCache,
} from '@/stores/panes/cache-policy'

describe('pane cache policies', () => {
  it('expires unprotected negative icons while retaining protected paths', () => {
    const now = 100_000
    const cache = {
      old: { value: null, touched: now - ICON_NEGATIVE_TTL_MS, weight: 1 },
      visible: { value: null, touched: now - ICON_NEGATIVE_TTL_MS, weight: 1 },
    }
    expect(
      pruneIconCache(cache, new Set(['visible']), { now: now, nativeIconsSupported: true }),
    ).toEqual({
      visible: cache.visible,
    })
  })

  it('does not retain unsupported-platform negative icon history', () => {
    expect(
      pruneIconCache({ none: { value: null, touched: 1, weight: 1 } }, new Set(), {
        now: 2,
        nativeIconsSupported: false,
      }),
    ).toEqual({})
  })

  it('uses real recency so a fresh negative entry is retained until its TTL expires', () => {
    const now = Date.now()
    const cache = { fresh: { value: null, touched: now, weight: 1 } }
    expect(pruneIconCache(cache, new Set(), { now: now, nativeIconsSupported: true })).toEqual(
      cache,
    )
    expect(
      pruneIconCache(cache, new Set(), {
        now: now + ICON_NEGATIVE_TTL_MS,
        nativeIconsSupported: true,
      }),
    ).toEqual({})
  })

  it('honors icon entry and byte limits deterministically', () => {
    const oversized = Object.fromEntries(
      Array.from({ length: MAX_ICON_CACHE_ENTRIES + 1 }, (_, index) => [
        `icon-${index}`,
        { value: 'x', touched: index, weight: MAX_ICON_CACHE_BYTES },
      ]),
    )
    const newestKey = `icon-${MAX_ICON_CACHE_ENTRIES}`
    const result = pruneIconCache(oversized, new Set(), { now: 10, nativeIconsSupported: true })
    expect(result).toEqual({ [newestKey]: oversized[newestKey] })
  })

  it('bounds size state while preserving selected targets', () => {
    const excessCount = 2
    const cache = Object.fromEntries(
      Array.from({ length: MAX_SIZE_CACHE_ENTRIES + excessCount }, (_, index) => [
        `${index}`,
        index,
      ]),
    )
    const result = pruneSizeCache(cache, new Set(['0']))
    const expected = { ...cache }
    delete expected['1']
    delete expected['10']
    expect(result).toEqual(expected)
  })
})
