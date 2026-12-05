import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach } from 'vitest'
import { echoSavedConfig } from '@/tests/ipc-mock'
import { EverythingBanner } from '@/components/states/EverythingBanner'
import { useConfigStore } from '@/stores/config-store'
import { usePanesStore } from '@/stores/panes-store'
import {
  EVERYTHING_INDEX_READY,
  EVERYTHING_INDEX_UNAVAILABLE,
  macIndexStatus,
} from '@/tests/utils/index-status-fixtures'
import { createPlatformStub } from '@/tests/utils/dom-stubs'
import { resetAppStores } from '@/tests/utils/stores'

const platform = createPlatformStub()

beforeEach(() => {
  resetAppStores()
  platform.set('Win32')
})

afterEach(() => {
  platform.restore()
})

describe('EverythingBanner', () => {
  it('shows on Windows when Everything is unavailable and persists dismissal', async () => {
    const user = userEvent.setup()
    usePanesStore.setState({
      folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
    })

    const saveConfig = echoSavedConfig()

    render(<EverythingBanner />)
    expect(screen.getByRole('status', { name: 'Everything unavailable' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Dismiss Everything banner' }))

    expect(useConfigStore.getState().dismissedEverythingBanner).toBe(true)
    expect(saveConfig.mock.calls).toEqual([
      [
        expect.objectContaining({
          config: expect.objectContaining({ dismissedEverythingBanner: true }),
        }),
      ],
    ])
    expect(screen.queryByRole('status', { name: 'Everything unavailable' })).not.toBeInTheDocument()
  })

  it('does not show when Everything is available', () => {
    usePanesStore.setState({
      folderSizeIndexStatus: EVERYTHING_INDEX_READY,
    })
    render(<EverythingBanner />)
    expect(screen.queryByRole('status', { name: 'Everything unavailable' })).not.toBeInTheDocument()
  })

  it('does not show for other backends or before the status loads', () => {
    render(<EverythingBanner />)
    expect(screen.queryByRole('status', { name: 'Everything unavailable' })).not.toBeInTheDocument()
    act(() =>
      usePanesStore.setState({
        folderSizeIndexStatus: macIndexStatus({
          isAvailable: false,
          state: 'unavailable',
          fileNamesAvailable: false,
        }),
      }),
    )
    expect(screen.queryByRole('status', { name: 'Everything unavailable' })).not.toBeInTheDocument()
  })

  it('does not show on non-Windows platforms', () => {
    platform.set('MacIntel')
    usePanesStore.setState({
      folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
    })
    render(<EverythingBanner />)
    expect(screen.queryByRole('status', { name: 'Everything unavailable' })).not.toBeInTheDocument()
  })
})
