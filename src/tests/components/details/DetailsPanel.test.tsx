import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { DetailsPanel } from '@/components/details/DetailsPanel'
import { usePanesStore } from '@/stores/panes-store'
import { usePropertiesDialogStore } from '@/stores/properties-dialog-store'
import type { DirectoryEntry } from '@/lib/types/ipc'

function entry(overrides: Partial<DirectoryEntry> = {}): DirectoryEntry {
  return {
    id: 'docs',
    name: 'Documents',
    path: 'C:\\Users\\Omega\\Documents',
    isDir: true,
    sizeBytes: null,
    itemCount: 4,
    typeLabel: 'Folder',
    modifiedAt: '2026-06-20T10:15:00Z',
    createdAt: '2026-06-01T10:15:00Z',
    attributes: [],
    isHidden: false,
    isSystem: false,
    ...overrides,
  }
}

beforeEach(() => {
  ipc.install()
  usePanesStore.getState().reset()
  usePropertiesDialogStore.getState().close()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('DetailsPanel', () => {
  it('renders the no-selection placeholder for an empty pane', () => {
    render(<DetailsPanel paneId="left" />)
    expect(screen.getByText('No selection')).toBeInTheDocument()
  })

  it('renders details and acts on the action buttons', async () => {
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const openPath = vi.fn(() => undefined)
    ipc.override('open_path', openPath)

    const file = entry({
      id: 'r',
      name: 'Report.txt',
      path: 'C:\\Users\\Omega\\Report.txt',
      isDir: false,
      typeLabel: 'TXT file',
    })
    usePanesStore.setState((state) => ({
      panes: {
        ...state.panes,
        left: { ...state.panes.left, entries: [file], focusedEntryId: 'r' },
      },
    }))

    render(<DetailsPanel paneId="left" />)
    expect(screen.getByText('Report.txt')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Copy path' }))
    await user.click(screen.getByRole('button', { name: 'Properties' }))

    expect(openPath).toHaveBeenCalledWith({ path: 'C:\\Users\\Omega\\Report.txt' })
    expect(writeText).toHaveBeenCalledWith('C:\\Users\\Omega\\Report.txt')
    await waitFor(() =>
      expect(usePropertiesDialogStore.getState().dialog).toMatchObject({
        items: [expect.objectContaining({ path: 'C:\\Users\\Omega\\Report.txt' })],
      }),
    )
  })

  it('navigates when opening a focused folder', async () => {
    const user = userEvent.setup()
    const navigate = vi.fn(() => Promise.resolve())
    usePanesStore.setState((state) => ({
      navigatePane: navigate,
      panes: {
        ...state.panes,
        left: { ...state.panes.left, entries: [entry()], focusedEntryId: 'docs' },
      },
    }))

    render(<DetailsPanel paneId="left" />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(navigate).toHaveBeenCalledWith('left', 'C:\\Users\\Omega\\Documents')
  })
})
