import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { EmptyState } from '@/components/states/EmptyState'

describe('EmptyState', () => {
  it('offers a new folder from the empty state', async () => {
    const user = userEvent.setup()
    const onNewFolder = vi.fn()
    render(<EmptyState onNewFolder={onNewFolder} />)

    expect(screen.getByRole('status', { name: 'Empty folder' })).toBeInTheDocument()
    expect(screen.getByText('This folder is empty')).toBeInTheDocument()
    expect(screen.getByText('Drag files here, or create a folder.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New folder' }))

    expect(onNewFolder.mock.calls).toEqual([[expect.objectContaining({ type: 'click' })]])
  })

  it('renders the empty state without an action where folders cannot be created', () => {
    render(<EmptyState />)

    expect(screen.getByText('Nothing is here.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
