import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ResizeHandle } from '@/components/shell/ResizeHandle'

const DEFAULT_VALUE = 204
const MIN_VALUE = 160
const MAX_VALUE = 480
const GRAB_POINT_X = 200
const FIRST_RESIZE_DELTA = 120
const SECOND_RESIZE_DELTA = 160
const HORIZONTAL_RESIZE_DELTA = -30

function setup(overrides: Partial<Parameters<typeof ResizeHandle>[0]> = {}) {
  const onDragStart = vi.fn()
  const onResize = vi.fn()
  const onStep = vi.fn()
  const onCommit = vi.fn()
  render(
    <ResizeHandle
      ariaLabel="Resize folder tree"
      value={DEFAULT_VALUE}
      min={MIN_VALUE}
      max={MAX_VALUE}
      onDragStart={onDragStart}
      onResize={onResize}
      onStep={onStep}
      onCommit={onCommit}
      {...overrides}
    />,
  )
  const handle = screen.getByRole('separator', { name: 'Resize folder tree' })
  return { handle, onDragStart, onResize, onStep, onCommit }
}

describe('ResizeHandle', () => {
  it('exposes the current value through ARIA attributes', () => {
    const { handle } = setup()
    expect(handle).toHaveAttribute('aria-orientation', 'vertical')
    expect(handle).toHaveAttribute('aria-valuenow', '204')
    expect(handle).toHaveAttribute('aria-valuemin', '160')
    expect(handle).toHaveAttribute('aria-valuemax', '480')
  })

  it('reports movement relative to the grab point and commits on release', () => {
    const { handle, onDragStart, onResize, onCommit } = setup()
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: GRAB_POINT_X })
    expect(onDragStart.mock.calls).toEqual([[]])
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: GRAB_POINT_X + FIRST_RESIZE_DELTA })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: GRAB_POINT_X + SECOND_RESIZE_DELTA })
    expect(onResize.mock.calls).toEqual([[FIRST_RESIZE_DELTA], [SECOND_RESIZE_DELTA]])
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(onCommit.mock.calls).toEqual([[]])
  })

  it('ignores movement when no drag is active', () => {
    const { handle, onResize, onCommit } = setup()
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 320 })
    expect(onResize).not.toHaveBeenCalled()
    fireEvent.pointerUp(handle, { pointerId: 1 })
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('ignores non-primary pointer buttons', () => {
    const { handle, onResize } = setup()
    fireEvent.pointerDown(handle, { button: 2, pointerId: 1, clientX: 200 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 320 })
    expect(onResize).not.toHaveBeenCalled()
  })

  it('ends the drag on pointer cancel', () => {
    const { handle, onResize, onCommit } = setup()
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 200 })
    fireEvent.pointerCancel(handle, { pointerId: 1 })
    expect(onCommit.mock.calls).toEqual([[]])
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 999 })
    expect(onResize).not.toHaveBeenCalled()
  })

  it('drags along Y and nudges with up/down when horizontal', () => {
    const { handle, onResize, onStep } = setup({ orientation: 'horizontal' })
    expect(handle).toHaveAttribute('aria-orientation', 'horizontal')
    expect(handle.className).toContain('cursor-row-resize')
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 500, clientY: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900, clientY: 70 })
    expect(onResize).toHaveBeenCalledWith(HORIZONTAL_RESIZE_DELTA)
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(onStep).not.toHaveBeenCalled()
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(onStep.mock.calls).toEqual([[-1], [1]])
  })

  it('nudges with the arrow keys and ignores other keys', () => {
    const { handle, onStep, onCommit } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(onStep.mock.calls).toEqual([[-1], [1]])
    expect(onCommit.mock.calls).toEqual([[], []])
    fireEvent.keyDown(handle, { key: 'Enter' })
    expect(onStep.mock.calls).toEqual([[-1], [1]])
  })
})
