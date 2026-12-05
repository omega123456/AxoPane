import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { echoSavedConfig, ipc } from '@/tests/ipc-mock'
import { fixtures } from '@/tests/fixtures'
import { BACK_MOUSE_BUTTON, FORWARD_MOUSE_BUTTON, MIDDLE_MOUSE_BUTTON } from '@/lib/mouse-buttons'
import { renderApp } from '@/tests/utils/render-app'
import {
  LEFT_PANE_LABEL,
  requireRowInPane,
  RIGHT_PANE_LABEL,
  waitForRowInPane,
} from '@/tests/utils/pane-rows'
import { OMEGA_HOME, PROJECTS_ROOT } from '@/tests/utils/fixture-constants'
import { usePanesStore } from '@/stores/panes-store'
import {
  dispatchMouseUp,
  documents,
  DOCUMENTS_PATH,
  installListDirOverride,
  media,
  report,
  SELECTED_ROW_CLASSES,
} from './app-test-helpers'

describe('App interactions', () => {
  it('toggles theme via the command bar button', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    installListDirOverride()
    renderApp()

    const toggle = await screen.findByRole('button', { name: 'Light theme' })
    expect(document.documentElement).toHaveClass('dark')

    await user.click(toggle)

    expect(document.documentElement).not.toHaveClass('dark')
    await waitFor(() => {
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({
            theme: 'light',
          }),
        }),
      )
    })
  })

  it('migrates a stale F5 refresh config and keeps F5 mapped to confirmed copy between panes', async () => {
    const user = userEvent.setup()
    const saveConfig = echoSavedConfig()
    const startOp = vi.fn(() => 'op-1')
    ipc.override('load_config', { ...fixtures.load_config, keybindings: { refresh: ['F5'] } })
    ipc.override('start_op', startOp)
    installListDirOverride()
    renderApp()

    const leftPane = await screen.findByLabelText(LEFT_PANE_LABEL)
    await waitForRowInPane(LEFT_PANE_LABEL, report.name)
    await waitFor(() => expect(ipc.listenerCount('icon://state')).toBeGreaterThan(0))

    leftPane.focus()
    await user.keyboard('{ArrowDown}{ArrowDown}{F5}')
    const copyDialog = screen.getByRole('dialog', { name: 'Confirm copy' })
    expect(copyDialog).toBeInTheDocument()
    expect(within(copyDialog).getByText(OMEGA_HOME)).toBeInTheDocument()
    expect(within(copyDialog).getByText(PROJECTS_ROOT)).toBeInTheDocument()
    expect(within(copyDialog).getByText(/^Report\.txt · /)).toBeInTheDocument()
    expect(startOp).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Copy' }))

    expect(startOp).toHaveBeenCalledWith({
      kind: 'copy',
      destinationDir: PROJECTS_ROOT,
      items: [
        {
          sourcePath: report.path,
          name: report.name,
          sizeBytes: report.sizeBytes,
        },
      ],
    })

    await waitFor(() => {
      expect(saveConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          config: expect.objectContaining({
            keybindings: expect.objectContaining({
              refresh: ['Ctrl+R'],
              copyToOtherPane: ['F5'],
            }),
          }),
        }),
      )
    })
  })

  it('toggles sorting when a header is clicked', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    const modifiedHeader = await within(screen.getByLabelText(LEFT_PANE_LABEL)).findByRole(
      'button',
      { name: /Modified/i },
    )
    await user.click(modifiedHeader)

    await waitFor(() => {
      const rows = within(screen.getByLabelText(LEFT_PANE_LABEL))
        .getAllByRole('row')
        .filter((row) => row.getAttribute('data-parent-row') !== 'true')
      expect(rows[0]).toHaveTextContent(media.name)
    })
  })

  it('filters the active pane and clears with escape', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    const filter = await screen.findByRole('textbox', { name: 'Left pane filter' })
    await user.type(filter, media.name)

    await waitFor(() => {
      const leftPane = within(screen.getByLabelText(LEFT_PANE_LABEL))
      expect(leftPane.getByText(media.name)).toBeInTheDocument()
      expect(leftPane.queryByText(documents.name)).not.toBeInTheDocument()
    })

    await user.type(filter, '{Escape}')

    await waitFor(() => {
      expect(
        within(screen.getByLabelText(LEFT_PANE_LABEL)).getByText(documents.name),
      ).toBeInTheDocument()
    })
  })

  it('switches the active pane when Tab is pressed', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    const leftPane = await screen.findByLabelText(LEFT_PANE_LABEL)
    const rightPane = await screen.findByLabelText(RIGHT_PANE_LABEL)

    leftPane.focus()
    expect(usePanesStore.getState().activePaneId).toBe('left')

    await user.keyboard('{Tab}')
    expect(usePanesStore.getState().activePaneId).toBe('right')
    expect(document.activeElement).toBe(rightPane)

    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(usePanesStore.getState().activePaneId).toBe('left')
    expect(document.activeElement).toBe(leftPane)
  })

  it('navigates back and forward with the mouse side buttons', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    const leftPane = await screen.findByLabelText(LEFT_PANE_LABEL)
    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)

    const startPath = usePanesStore.getState().panes.left.path
    leftPane.focus()
    await user.keyboard('{Enter}')

    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.path).toBe(DOCUMENTS_PATH)
    })

    dispatchMouseUp(BACK_MOUSE_BUTTON)
    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.path).toBe(startPath)
    })

    dispatchMouseUp(FORWARD_MOUSE_BUTTON)
    await waitFor(() => {
      expect(usePanesStore.getState().panes.left.path).toBe(DOCUMENTS_PATH)
    })
  })

  it('ignores mouse side buttons that are not back/forward', async () => {
    installListDirOverride()
    renderApp()

    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)
    const startPath = usePanesStore.getState().panes.left.path

    dispatchMouseUp(MIDDLE_MOUSE_BUTTON)

    expect(usePanesStore.getState().panes.left.path).toBe(startPath)
  })

  it('supports click, ctrl-click, and shift-click selection', async () => {
    const user = userEvent.setup()
    installListDirOverride()
    renderApp()

    await waitForRowInPane(LEFT_PANE_LABEL, documents.name)
    const documentsRow = requireRowInPane(LEFT_PANE_LABEL, documents.name)
    const mediaRow = requireRowInPane(LEFT_PANE_LABEL, media.name)
    const reportRow = requireRowInPane(LEFT_PANE_LABEL, report.name)

    await user.click(documentsRow)
    await user.keyboard('[ControlLeft>]')
    await user.click(mediaRow)
    await user.keyboard('[/ControlLeft]')
    await user.keyboard('[ShiftLeft>]')
    await user.click(reportRow)
    await user.keyboard('[/ShiftLeft]')

    expect(mediaRow.className).toContain(SELECTED_ROW_CLASSES)
    expect(reportRow.className).toContain(SELECTED_ROW_CLASSES)
  })
})
