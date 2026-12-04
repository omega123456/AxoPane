import { render, screen } from '@testing-library/react'
import { LoadingSkeleton } from '@/components/states/LoadingSkeleton'

describe('LoadingSkeleton', () => {
  it('renders static loading rows with a status role', () => {
    render(<LoadingSkeleton />)

    const status = screen.getByRole('status', { name: 'Loading folder' })
    expect(status).toBeInTheDocument()
    expect(status.querySelector('.animate-pulse')).toBeNull()
  })
})
