import { StrictMode } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsModal } from '@/components/dialogs/SettingsModal'
import { echoSavedConfig, ipc } from '@/tests/ipc-mock'
import { useConfigStore } from '@/stores/config-store'
import { useKeymapStore } from '@/stores/keymap-store'
import { useLayoutStore } from '@/stores/layout-store'
import { usePanesStore } from '@/stores/panes-store'
import { useSettingsStore } from '@/stores/settings-store'
import { useThemeStore } from '@/stores/theme-store'
import { useTabsStore } from '@/stores/tabs-store'
import { createPlatformStub } from '@/tests/utils/dom-stubs'
import { APP_VERSION_LABEL } from '@/tests/utils/fixture-constants'
import { resetAppStores } from '@/tests/utils/stores'

const platform = createPlatformStub()

function requireTableRow(element: Element) {
  const row = element.closest('tr')
  if (!row) {
    throw new Error(`No table row contains ${element.textContent ?? ''}`)
  }
  return row
}

describe('SettingsModal general sections', () => {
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

  it('captures shortcuts from the window, detects conflicts, and applies immediately on macOS', async () => {
    const user = userEvent.setup()
    useSettingsStore.getState().open('keybindings')

    render(<SettingsModal />)

    const renameButton = screen.getByRole('button', { name: 'Capture Rename shortcut' })
    await user.click(renameButton)
    fireEvent.keyDown(window, { key: 'r', metaKey: true })

    await waitFor(() => {
      expect(useKeymapStore.getState().bindings.rename).toEqual(['Ctrl+R'])
    })
    expect(screen.getAllByText('Conflict').map((badge) => badge.textContent)).toEqual([
      'Conflict',
      'Conflict',
    ])

    const renameRow = requireTableRow(renameButton)

    await user.click(within(renameRow).getByRole('button', { name: 'Reset' }))

    await waitFor(() => {
      expect(useKeymapStore.getState().bindings.rename).toEqual(['F2'])
    })
  })

  it('renders reserved clipboard commands as non-remappable system defaults', async () => {
    useSettingsStore.getState().open('keybindings')

    render(<SettingsModal />)

    await screen.findByText(APP_VERSION_LABEL)

    expect(screen.queryByRole('button', { name: 'Capture Copy shortcut' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Capture Cut shortcut' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Capture Paste shortcut' })).toBeNull()

    const copyRow = requireTableRow(screen.getByText('Copy'))
    expect(within(copyRow).getByText('System default')).toBeInTheDocument()
    expect(within(copyRow).queryByRole('button', { name: 'Reset' })).toBeNull()
    expect(within(copyRow).queryByText('Conflict')).toBeNull()
  })

  it('auto-saves theme, hidden-file, and column changes on Windows', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    platform.set('Win32')
    useSettingsStore.getState().open('layout')

    render(<SettingsModal />)

    await user.click(screen.getByRole('switch', { name: 'Show hidden files' }))
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    await user.click(screen.getByRole('button', { name: 'Columns' }))
    await user.click(screen.getByRole('switch', { name: 'Created column' }))

    await waitFor(() => {
      expect(usePanesStore.getState().showHiddenFiles).toBe(true)
      expect(useThemeStore.getState().preference).toBe('dark')
      expect(useLayoutStore.getState().detailsVisible).toBe(false)
      expect(
        useLayoutStore.getState().columns.find((column) => column.key === 'created')?.visible,
      ).toBe(true)
      expect(saveConfig).toHaveBeenCalled()
    })
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Columns' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Columns' })).toHaveAttribute('aria-current', 'page')
  })

  it('persists each settings change exactly once under StrictMode', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    useSettingsStore.getState().open('dates')

    render(
      <StrictMode>
        <SettingsModal />
      </StrictMode>,
    )
    await screen.findByText(APP_VERSION_LABEL)

    const showTimeSwitch = screen.getByRole('switch', { name: 'Show time' })

    await user.click(showTimeSwitch)
    await waitFor(() =>
      expect(saveConfig.mock.calls.map(([payload]) => payload.config.showTime)).toEqual([true]),
    )
    expect(useConfigStore.getState().showTime).toBe(true)

    await user.click(showTimeSwitch)
    await waitFor(() =>
      expect(saveConfig.mock.calls.map(([payload]) => payload.config.showTime)).toEqual([
        true,
        false,
      ]),
    )
    expect(useConfigStore.getState().showTime).toBe(false)
  })

  it('auto-saves the active queue toast expansion toggle', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    useSettingsStore.getState().open('layout')

    render(<SettingsModal />)
    await screen.findByText(APP_VERSION_LABEL)

    const toggle = screen.getByRole('switch', { name: 'Auto-expand active queue toasts' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')

    await user.click(toggle)

    await waitFor(() => {
      expect(useConfigStore.getState().autoExpandActiveQueueToasts).toBe(true)
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({ autoExpandActiveQueueToasts: true }),
        }),
      )
    })
  })

  it('updates the default view for future tabs without mutating open tabs', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    useSettingsStore.getState().open('layout')
    const originalTabMode = useTabsStore.getState().panes.left.tabs[0]?.viewMode

    render(<SettingsModal />)
    await user.click(screen.getByRole('radio', { name: 'Large thumbnails' }))

    await waitFor(() => {
      expect(useLayoutStore.getState().defaultViewMode).toBe('thumbnails')
      expect(saveConfig).toHaveBeenCalled()
    })
    expect(useTabsStore.getState().panes.left.tabs[0]?.viewMode).toBe(originalTabMode)
  })

  it('persists the update check frequency from the Updates section', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    useSettingsStore.getState().open('updates')

    render(<SettingsModal />)

    await user.selectOptions(screen.getByLabelText('Update check frequency'), 'Every hour')

    await waitFor(() => {
      expect(useConfigStore.getState().updateCheckInterval).toBe('1h')
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({ updateCheckInterval: '1h' }),
        }),
      )
    })
  })

  it('persists the date format, time, seconds, and relative toggles from the Dates section', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    useSettingsStore.getState().open('dates')

    render(<SettingsModal />)

    await user.selectOptions(screen.getByRole('combobox', { name: 'Date format' }), '30th Jun 2026')
    await user.click(screen.getByRole('switch', { name: 'Show time' }))
    await user.click(screen.getByRole('switch', { name: 'Show seconds' }))
    await user.click(screen.getByRole('switch', { name: 'Relative dates' }))

    await waitFor(() => {
      expect(useConfigStore.getState().dateFormat).toBe('dme')
      expect(useConfigStore.getState().showTime).toBe(true)
      expect(useConfigStore.getState().showSeconds).toBe(true)
      expect(useConfigStore.getState().relativeDates).toBe(true)
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({
            dateFormat: 'dme',
            showTime: true,
            showSeconds: true,
            relativeDates: true,
          }),
        }),
      )
    })
  })

  it('applies a zoom selection immediately on macOS', async () => {
    const user = userEvent.setup()
    useSettingsStore.getState().open('layout')

    const setProperty = vi.spyOn(document.documentElement.style, 'setProperty')
    render(<SettingsModal />)

    await user.selectOptions(screen.getByRole('combobox', { name: 'Zoom' }), '125')

    await waitFor(() => {
      expect(useLayoutStore.getState().zoom).toBe('125')
    })
    expect(setProperty).toHaveBeenCalledWith('zoom', '1.25')
    setProperty.mockRestore()
  })

  it('resets back to defaults immediately on Windows', async () => {
    const user = userEvent.setup()
    platform.set('Win32')
    useSettingsStore.getState().open('layout')

    render(<SettingsModal />)

    await user.click(screen.getByRole('switch', { name: 'Show hidden files' }))
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    const expander = screen.getByRole('button', { name: /Reset to defaults/ })
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull()
    await user.click(expander)
    expect(expander).toHaveAttribute('aria-expanded', 'true')
    await user.click(screen.getByRole('button', { name: 'Reset' }))

    expect(screen.getByRole('switch', { name: 'Show hidden files' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(screen.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => {
      expect(usePanesStore.getState().showHiddenFiles).toBe(false)
      expect(useThemeStore.getState().preference).toBe('system')
      expect(useLayoutStore.getState().detailsVisible).toBe(false)
    })
  })

  it('shows the logs tab with the capture level and viewer', async () => {
    const user = userEvent.setup()
    const setLogLevel = vi.fn(() => undefined)
    ipc.override('set_log_level', setLogLevel)
    ipc.override('read_logs', [])
    useSettingsStore.getState().open('logs')

    render(<SettingsModal />)

    expect(await screen.findByTestId('log-viewer')).toBeInTheDocument()
    const captureSelect = screen.getByLabelText('Capture level')
    expect(captureSelect).toHaveValue('info')

    await user.selectOptions(captureSelect, 'debug')

    expect(setLogLevel).toHaveBeenCalledWith({ level: 'debug' })
    await waitFor(() => expect(useConfigStore.getState().logLevel).toBe('debug'))
  })
})
