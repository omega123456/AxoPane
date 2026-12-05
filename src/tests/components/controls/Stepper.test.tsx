import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Stepper } from '@/components/controls'

const INITIAL_THREADS = 4
const MIN_THREADS = 2
const MAX_THREADS = 8
const THREAD_STEP = 2
const INCREMENTED_THREADS = INITIAL_THREADS + THREAD_STEP
const DECREMENTED_THREADS = INITIAL_THREADS - THREAD_STEP

describe('Stepper', () => {
  it('increments and decrements within bounds', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(
      <Stepper
        ariaLabel="Worker threads"
        value={INITIAL_THREADS}
        min={MIN_THREADS}
        max={MAX_THREADS}
        step={THREAD_STEP}
        onChange={onChange}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Increase' }))
    await user.click(screen.getByRole('button', { name: 'Decrease' }))

    expect(onChange.mock.calls).toEqual([[INCREMENTED_THREADS], [DECREMENTED_THREADS]])
  })
})
