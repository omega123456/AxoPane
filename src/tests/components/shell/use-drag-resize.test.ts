import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useDragResize } from '@/components/shell/use-drag-resize'
import { echoSavedConfig } from '@/tests/ipc-mock'

const INITIAL_VALUE = 100
const RERENDERED_VALUE = 140
const RESIZE_DELTA = 25
const EXPECTED_RESIZED_VALUE = 125
const STEP_INITIAL_VALUE = 50
const STEP_SIZE = 16
const TWO_STEPS_BACK = -2
const EXPECTED_STEPPED_VALUE = 18

describe('useDragResize', () => {
  it('resizes relative to the value captured when the drag started', () => {
    const setValue = vi.fn()
    const { result, rerender } = renderHook(
      (value: number) => useDragResize({ value: value, stepSize: 10, setValue: setValue }),
      { initialProps: INITIAL_VALUE },
    )

    result.current.onDragStart()
    rerender(RERENDERED_VALUE)
    result.current.onResize(RESIZE_DELTA)

    expect(setValue).toHaveBeenCalledWith(EXPECTED_RESIZED_VALUE)
  })

  it('steps from the current value by the step size', () => {
    const setValue = vi.fn()
    const { result } = renderHook(() =>
      useDragResize({ value: STEP_INITIAL_VALUE, stepSize: STEP_SIZE, setValue: setValue }),
    )

    result.current.onStep(TWO_STEPS_BACK)

    expect(setValue).toHaveBeenCalledWith(EXPECTED_STEPPED_VALUE)
  })

  it('persists the app config on commit', async () => {
    const saved = echoSavedConfig()
    const { result } = renderHook(() => useDragResize({ value: 1, stepSize: 1, setValue: vi.fn() }))

    result.current.onCommit()

    await vi.waitFor(() => expect(saved).toHaveBeenCalled())
  })
})
