import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, vi } from 'vitest'
import { UpdateBanner } from '@/components/states/UpdateBanner'
import { useUpdaterStore } from '@/stores/updater-store'
import { appUpdate } from '@/tests/utils/update-fixtures'

beforeEach(() => {
  useUpdaterStore.getState().dismiss()
})

describe('UpdateBanner', () => {
  it('renders nothing when no update is available', () => {
    const { container } = render(<UpdateBanner />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the available version and installs on click', async () => {
    const user = userEvent.setup()
    const downloadAndInstall = vi.fn(() => Promise.resolve())
    vi.spyOn(useUpdaterStore.getState(), 'downloadAndInstall').mockImplementation(
      downloadAndInstall,
    )
    const update = appUpdate()
    useUpdaterStore.getState().setAvailable(update, {
      currentVersion: '0.1.0',
      version: '0.2.0',
      notes: 'Fixes',
    })

    render(<UpdateBanner />)
    const bar = screen.getByRole('status', { name: 'Update available' })
    expect(bar).toHaveAttribute('data-severity', 'info')
    expect(bar).toHaveTextContent('Update ready')
    expect(bar).toHaveTextContent('AxoPane 0.2.0 installs when you restart.')

    await user.click(screen.getByRole('button', { name: 'Restart' }))
    expect(downloadAndInstall.mock.calls).toEqual([[]])
  })

  it('renders an install failure message', () => {
    const update = appUpdate()
    useUpdaterStore.getState().setAvailable(update, { currentVersion: '0.1.0', version: '0.2.0' })
    useUpdaterStore.getState().setStatus('error', 'network down')

    render(<UpdateBanner />)
    const bar = screen.getByRole('alert', { name: 'Update available' })
    expect(bar).toHaveAttribute('data-severity', 'error')
    expect(bar).toHaveTextContent('Update failed')
    expect(bar).toHaveTextContent('network down')
    expect(useUpdaterStore.getState().outcome.status).toBe('error')
  })

  it('dismisses the banner', async () => {
    const user = userEvent.setup()
    useUpdaterStore
      .getState()
      .setAvailable(appUpdate(), { currentVersion: '0.1.0', version: '0.2.0' })

    render(<UpdateBanner />)
    await user.click(screen.getByRole('button', { name: /dismiss update banner/i }))
    expect(useUpdaterStore.getState().outcome.summary).toBeNull()
  })
})
