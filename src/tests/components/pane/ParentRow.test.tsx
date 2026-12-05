import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { ParentRow } from '@/components/pane/ParentRow'

describe('ParentRow', () => {
  it('reports every pointer click with its timestamp and activates on Enter', async () => {
    const user = userEvent.setup()
    const onPointerDown = vi.fn()
    const onActivate = vi.fn()
    const onFocus = vi.fn()

    render(
      <ParentRow
        isActivePane
        isFocused
        onPointerDown={onPointerDown}
        onActivate={onActivate}
        onFocus={onFocus}
      />,
    )

    const row = screen.getByRole('row', { name: 'Go to parent folder' })
    await user.click(row)
    expect(onPointerDown.mock.calls).toEqual([[]])
    expect(onFocus.mock.calls).toEqual([[]])
    expect(onActivate.mock.calls).toEqual([[expect.any(Number)]])

    // Keyboard-synthesized clicks (detail 0) never join click pairing.
    fireEvent.click(row, { detail: 0 })
    expect(onActivate.mock.calls).toEqual([[expect.any(Number)]])

    fireEvent.keyDown(row, { key: 'Enter' })
    expect(onActivate.mock.calls).toEqual([[expect.any(Number)], []])
  })

  it('renders without the active focus ring when inactive', () => {
    render(
      <ParentRow
        isActivePane={false}
        isFocused
        onPointerDown={vi.fn()}
        onActivate={vi.fn()}
        onFocus={vi.fn()}
      />,
    )

    expect(screen.getByRole('row', { name: 'Go to parent folder' })).not.toHaveClass('ring-2')
  })
})
