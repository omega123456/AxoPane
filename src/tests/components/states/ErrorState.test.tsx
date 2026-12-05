import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { ErrorState } from '@/components/states/ErrorState'

describe('ErrorState', () => {
  it('names the folder in the error state and retries', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    render(<ErrorState path="D:\Archive" message="The drive was disconnected." onRetry={onRetry} />)

    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't open D:\\Archive")
    expect(screen.getByText('The drive was disconnected.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Go up' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(onRetry.mock.calls).toEqual([[expect.objectContaining({ type: 'click' })]])
  })
})
