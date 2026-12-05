import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { PermissionDenied } from '@/components/states/PermissionDenied'
import { ipc, captureFrontendLog } from '@/tests/ipc-mock'
import { createPlatformStub } from '@/tests/utils/dom-stubs'

const platform = createPlatformStub()

afterEach(() => {
  platform.restore()
})

describe('PermissionDenied', () => {
  it('offers to restart as administrator on Windows', async () => {
    platform.set('Win32')
    const user = userEvent.setup()
    const restart = vi.fn()
    ipc.override('restart_as_admin', restart)
    render(<PermissionDenied />)

    expect(screen.getByRole('alert', { name: 'Permission denied' })).toHaveTextContent(
      "You don't have access",
    )
    expect(screen.getByText('Windows blocks this folder for your account.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open as administrator' }))

    await waitFor(() => expect(restart.mock.calls).toEqual([[undefined]]))
  })

  it('opens the Full Disk Access settings on macOS', async () => {
    platform.set('MacIntel')
    const user = userEvent.setup()
    const openSettings = vi.fn()
    ipc.override('open_full_disk_access_settings', openSettings)
    render(<PermissionDenied />)

    expect(screen.getByText('macOS needs Full Disk Access for AxoPane.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open System Settings' }))

    await waitFor(() => expect(openSettings.mock.calls).toEqual([[undefined]]))
  })

  it('logs a permission fix that fails', async () => {
    platform.set('MacIntel')
    const user = userEvent.setup()
    const logged = captureFrontendLog()
    ipc.override('open_full_disk_access_settings', () => {
      throw new Error('denied')
    })
    render(<PermissionDenied />)

    await user.click(screen.getByRole('button', { name: 'Open System Settings' }))

    await waitFor(() =>
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'permission fix failed' }),
      ),
    )
  })
})
