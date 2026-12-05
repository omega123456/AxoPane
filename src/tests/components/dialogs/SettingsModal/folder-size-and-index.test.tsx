import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsModal } from '@/components/dialogs/SettingsModal'
import { echoSavedConfig, ipc } from '@/tests/ipc-mock'
import { useConfigStore } from '@/stores/config-store'
import { useKeymapStore } from '@/stores/keymap-store'
import { usePanesStore } from '@/stores/panes-store'
import { useSettingsStore } from '@/stores/settings-store'
import { useThemeStore } from '@/stores/theme-store'
import type { FolderSizeIndexStatus } from '@/lib/types/ipc'
import { createPlatformStub } from '@/tests/utils/dom-stubs'
import { APP_VERSION_LABEL } from '@/tests/utils/fixture-constants'
import { resetAppStores } from '@/tests/utils/stores'
import {
  EVERYTHING_INDEX_READY,
  EVERYTHING_INDEX_UNAVAILABLE,
  macIndexStatus,
} from '@/tests/utils/index-status-fixtures'

const NO_FOLDER_SIZE_BACKEND: FolderSizeIndexStatus = {
  backend: 'none',
  isAvailable: false,
  state: 'unavailable',
  fileNamesAvailable: false,
}

const platform = createPlatformStub()

describe('SettingsModal folder size and search index sections', () => {
  beforeEach(() => {
    echoSavedConfig()
    resetAppStores()
    useSettingsStore.getState().close()
    useKeymapStore.getState().reset()
    useThemeStore.getState().setThemePreference('system')
    platform.set('MacIntel')
  })

  afterEach(() => {
    platform.restore()
  })

  it('hides the auto folder size row when there is no folder-size backend', async () => {
    useSettingsStore.getState().open('layout')
    platform.set('MacIntel')
    usePanesStore.setState({ folderSizeIndexStatus: NO_FOLDER_SIZE_BACKEND })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    expect(
      screen.queryByRole('switch', { name: 'Automatically calculate folder sizes' }),
    ).not.toBeInTheDocument()
  })

  it('hides the auto folder size row when the backend is unavailable', async () => {
    useSettingsStore.getState().open('layout')
    platform.set('Win32')
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    expect(
      screen.queryByRole('switch', { name: 'Automatically calculate folder sizes' }),
    ).not.toBeInTheDocument()
  })

  it('keys the Everything copy off the backend, without a status line', async () => {
    useSettingsStore.getState().open('layout')
    platform.set('MacIntel')
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    expect(
      screen.getByRole('switch', { name: 'Automatically calculate folder sizes' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Uses the Everything index/)).toBeInTheDocument()
    expect(screen.queryByText('Up to date')).not.toBeInTheDocument()
  })

  it.each([
    [{ state: 'notReady' }, 'Preparing…', 'Preparing…'],
    [{ state: 'indexing', itemsScanned: 1_234_567 }, 'Indexing… 1.2M items', 'Indexing…'],
    [{ state: 'indexing' }, 'Indexing…', 'Indexing…'],
    [{ state: 'updating' }, 'Updating…', 'Updating…'],
    [{ state: 'upToDate' }, 'Up to date', 'Up to date'],
    [{ state: 'paused', pauseReason: 'lowPowerMode' }, 'Paused in Low Power Mode', null],
    [{ state: 'paused', pauseReason: 'thermal' }, 'Paused to keep your Mac cool', null],
  ] as const)('shows the macOS copy and the %o status line', async (status, visible, announced) => {
    useSettingsStore.getState().open('searchIndex')
    platform.set('Win32')
    usePanesStore.setState({ folderSizeIndexStatus: macIndexStatus({ ...status }) })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    expect(
      screen.getByRole('switch', { name: 'Automatically calculate folder sizes' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/Folders you open are sized right away\./)).toBeInTheDocument()
    expect(screen.queryByText(/Uses the Everything index/)).not.toBeInTheDocument()
    expect(screen.getByText(visible, { selector: '[aria-hidden="true"]' })).toBeInTheDocument()
    expect(screen.getAllByRole('status')[0]).toHaveTextContent(announced ?? visible)
  })

  it('moves the macOS folder size toggle into Search index, right after View and layout', async () => {
    const user = userEvent.setup()
    useSettingsStore.getState().open('layout')
    usePanesStore.setState({ folderSizeIndexStatus: macIndexStatus() })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    const labels = within(nav)
      .getAllByRole('button')
      .map((button) => button.textContent)
    const leadingSections = 2
    expect(labels.slice(0, leadingSections)).toEqual(['View and layout', 'Search index'])
    expect(
      screen.queryByRole('switch', { name: 'Automatically calculate folder sizes' }),
    ).not.toBeInTheDocument()

    await user.click(within(nav).getByRole('button', { name: 'Search index' }))

    expect(screen.getByRole('heading', { name: 'Search index' })).toBeInTheDocument()
    expect(
      screen.getByRole('switch', { name: 'Automatically calculate folder sizes' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Everything is indexed')).toBeInTheDocument()
  })

  it('renders no Search index section without the macOS index', async () => {
    platform.set('Win32')
    useSettingsStore.getState().open('layout')
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    expect(screen.queryByRole('button', { name: 'Search index' })).not.toBeInTheDocument()
    expect(screen.getByText(/Uses the Everything index/)).toBeInTheDocument()
  })

  it('shows the index warning with Try again even when the index is not available', async () => {
    const user = userEvent.setup()
    const retry = vi.fn()
    ipc.override('retry_folder_size_index', retry)
    useSettingsStore.getState().open('searchIndex')
    usePanesStore.setState({
      folderSizeIndexStatus: macIndexStatus({
        isAvailable: false,
        state: 'unavailable',
        fileNamesAvailable: false,
      }),
    })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    expect(
      screen.getByText("The index couldn't start", { selector: 'span:not(.sr-only)' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Search and folder sizes need the index.')).toBeInTheDocument()
    expect(screen.queryByText('Preparing…')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(retry.mock.calls).toEqual([[undefined]]))
  })

  it.each([
    [
      'macIndex',
      'Restore every setting to how AxoPane ships. Search index settings stay as they are.',
    ],
    ['everything', 'Restore every setting to how AxoPane ships'],
  ] as const)('words the reset expander for the %s backend', async (backend, description) => {
    useSettingsStore.getState().open('dates')
    usePanesStore.setState({
      folderSizeIndexStatus: { ...EVERYTHING_INDEX_READY, backend: backend },
    })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    expect(screen.getByRole('button', { name: /Reset to defaults/ })).toHaveTextContent(description)
  })

  it('offers no reset on the Search index page', async () => {
    useSettingsStore.getState().open('searchIndex')
    usePanesStore.setState({ folderSizeIndexStatus: macIndexStatus() })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    expect(screen.getByRole('heading', { name: 'Search index' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Reset to defaults/ })).not.toBeInTheDocument()
  })

  it('keeps the index toggles and exclusions when resetting to defaults', async () => {
    const user = userEvent.setup()
    const exclusions = ['/Users/alex/Projects/app/build-cache']
    useConfigStore.setState({
      indexExclusions: exclusions,
      indexFolders: true,
      indexFiles: true,
      showTime: true,
    })
    useSettingsStore.getState().open('dates')

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    await user.click(screen.getByRole('button', { name: /Reset to defaults/ }))
    await user.click(screen.getByRole('button', { name: 'Reset' }))

    await waitFor(() => expect(useConfigStore.getState().showTime).toBe(false))
    expect(useConfigStore.getState().indexExclusions).toEqual(exclusions)
    expect(useConfigStore.getState().indexFolders).toBe(true)
    expect(useConfigStore.getState().indexFiles).toBe(true)
  })

  it('shows the auto folder size toggle when Everything is available', async () => {
    useSettingsStore.getState().open('layout')
    platform.set('Win32')
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)
    expect(
      screen.getByRole('switch', { name: 'Automatically calculate folder sizes' }),
    ).toBeInTheDocument()
  })

  it('auto-saves the folder size toggle when Everything is available on Windows', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    platform.set('Win32')
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })
    useSettingsStore.getState().open('layout')

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)

    const toggle = screen.getByRole('switch', { name: 'Automatically calculate folder sizes' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    await user.click(toggle)

    await waitFor(() => {
      expect(useConfigStore.getState().autoFolderSize).toBe(false)
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({ config: expect.objectContaining({ autoFolderSize: false }) }),
      )
    })
  })
})
