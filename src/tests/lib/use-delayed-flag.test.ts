import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useDelayedFlag } from '@/lib/use-delayed-flag'

const FLAG_DELAY_MS = 1000
const JUST_BEFORE_DELAY_MS = 999
const HALF_DELAY_MS = 500

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

it('stays false until the value has been true for the full delay', () => {
  const { result } = renderHook(() => useDelayedFlag(true, FLAG_DELAY_MS))

  expect(result.current).toBe(false)

  act(() => {
    vi.advanceTimersByTime(JUST_BEFORE_DELAY_MS)
  })
  expect(result.current).toBe(false)

  act(() => {
    vi.advanceTimersByTime(1)
  })
  expect(result.current).toBe(true)
})

it('never turns true when the value clears before the delay elapses', () => {
  const { result, rerender } = renderHook(({ value }) => useDelayedFlag(value, FLAG_DELAY_MS), {
    initialProps: { value: true },
  })

  act(() => {
    vi.advanceTimersByTime(HALF_DELAY_MS)
  })
  rerender({ value: false })

  act(() => {
    vi.advanceTimersByTime(FLAG_DELAY_MS)
  })
  expect(result.current).toBe(false)
})

it('turns false immediately when the value clears after the delay', () => {
  const { result, rerender } = renderHook(({ value }) => useDelayedFlag(value, FLAG_DELAY_MS), {
    initialProps: { value: true },
  })

  act(() => {
    vi.advanceTimersByTime(FLAG_DELAY_MS)
  })
  expect(result.current).toBe(true)

  rerender({ value: false })
  expect(result.current).toBe(false)
})
