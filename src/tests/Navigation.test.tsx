import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { echoSavedSession, ipc } from './ipc-mock'
import type {
  DirectoryEntry,
  SessionBaseline,
  SessionRowDelta,
  SessionState,
} from '@/lib/types/ipc'
import { usePanesStore } from '@/stores/panes-store'
import { useTabsStore } from '@/stores/tabs-store'
import { renderApp } from './utils/render-app'
import { directoryEntry, fileEntry } from './utils/entry-fixtures'
import { OMEGA_HOME, PROJECTS_ROOT, windowsChildPath } from './utils/fixture-constants'
import { serveListingsByPath } from './utils/listings'
import {
  getRowInPane,
  LEFT_PANE_LABEL,
  requireRowInPane,
  waitForRowInPane,
} from './utils/pane-rows'
import { beginSessionResponse, sessionBaseline } from './utils/session-fixtures'
import { sessionTab } from './utils/tab-fixtures'

type UserSession = ReturnType<typeof userEvent.setup>

type SessionDeltaSpec = {
  baseline: SessionBaseline
  entries: DirectoryEntry[]
  delta: SessionRowDelta
}

const C_DRIVE_ROOT = 'C:\\'
const DOCUMENTS_PATH = windowsChildPath(OMEGA_HOME, 'Documents')
const MEDIA_PATH = windowsChildPath(OMEGA_HOME, 'Media')
const ADD_PATCH_SESSION_ID = 501
const REMOVE_PATCH_SESSION_ID = 502
const SAMPLE_ITEM_COUNT = 3
const SAMPLE_REPORT_BYTES = 1024

const DIRECTORY_DETAILS: Partial<DirectoryEntry> = {
  itemCount: SAMPLE_ITEM_COUNT,
  modifiedAt: '2026-06-20T10:15:00Z',
  createdAt: '2026-06-01T10:15:00Z',
}

const rootEntries = [
  directoryEntry(DOCUMENTS_PATH, { id: 'Documents', ...DIRECTORY_DETAILS }),
  directoryEntry(MEDIA_PATH, { id: 'Media', ...DIRECTORY_DETAILS }),
  fileEntry(windowsChildPath(OMEGA_HOME, 'Report.txt'), {
    id: 'Report.txt',
    sizeBytes: SAMPLE_REPORT_BYTES,
    typeLabel: 'TXT file',
    modifiedAt: DIRECTORY_DETAILS.modifiedAt,
    createdAt: DIRECTORY_DETAILS.createdAt,
  }),
]

const brandNewEntry = directoryEntry(windowsChildPath(OMEGA_HOME, 'Brand-New'), {
  id: 'Brand-New',
  ...DIRECTORY_DETAILS,
})

function installDefaults() {
  serveListingsByPath({
    [OMEGA_HOME]: rootEntries,
    [PROJECTS_ROOT]: rootEntries,
    [C_DRIVE_ROOT]: rootEntries,
  })
  echoSavedSession()
}

function leftTabGroup() {
  return screen.getByRole('group', { name: 'Left pane tabs' })
}

function leftTabs() {
  return useTabsStore.getState().panes.left.tabs
}

function leftTabPaths() {
  return leftTabs().map((tab) => tab.path)
}

async function openNewLeftTab(user: UserSession) {
  await user.click(within(leftTabGroup()).getByRole('button', { name: 'New tab in Left pane' }))
}

async function clickLeftTab(user: UserSession, key: string) {
  await user.pointer({ keys: key, target: within(leftTabGroup()).getAllByRole('tab')[0] })
}

async function renderNavigation() {
  installDefaults()
  renderApp()
  await waitForRowInPane(LEFT_PANE_LABEL, 'Documents')
}

function primeSessionListing(baseline: SessionBaseline) {
  installDefaults()
  ipc.override('begin_directory_session', (request) =>
    beginSessionResponse({
      paneId: request.paneId,
      tabId: request.tabId,
      path: request.path,
      baseline: baseline,
      entries: rootEntries,
    }),
  )
}

function emitSessionDelta(spec: SessionDeltaSpec) {
  const nextBaseline: SessionBaseline = {
    ...spec.baseline,
    watchRevision: spec.baseline.watchRevision + 1,
  }
  ipc.override('get_directory_session_range', {
    baseline: nextBaseline,
    totalRows: spec.entries.length,
    page: { pageIndex: 0, entries: spec.entries },
  })
  act(() => {
    ipc.emit('dir://session-patch', {
      mode: 'delta',
      paneId: 'left',
      tabId: leftTabs()[0].id,
      path: OMEGA_HOME,
      previousBaseline: spec.baseline,
      nextBaseline: nextBaseline,
      totalRows: spec.entries.length,
      deltas: [spec.delta],
    })
  })
}

describe('Navigation: tabs, breadcrumb, session, live patching', () => {
  it('opens, switches, and closes tabs in a pane', async () => {
    const user = userEvent.setup()
    await renderNavigation()

    await openNewLeftTab(user)

    await waitFor(() => {
      expect(leftTabPaths()).toEqual([OMEGA_HOME, C_DRIVE_ROOT])
    })

    const tabs = within(leftTabGroup()).getAllByRole('tab')
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true'])
    await user.click(tabs[0])
    await waitFor(() => {
      expect(useTabsStore.getState().panes.left.activeTabIndex).toBe(0)
    })

    const closeButton = within(leftTabGroup()).getAllByRole('button', { name: /Close tab/ })[0]
    await user.click(closeButton)
    await waitFor(() => {
      expect(leftTabPaths()).toEqual([C_DRIVE_ROOT])
    })
  })

  it('closes a tab on middle-click', async () => {
    const user = userEvent.setup()
    await renderNavigation()

    await openNewLeftTab(user)
    await waitFor(() => {
      expect(leftTabPaths()).toEqual([OMEGA_HOME, C_DRIVE_ROOT])
    })

    await clickLeftTab(user, '[MouseMiddle]')
    await waitFor(() => {
      expect(leftTabPaths()).toEqual([C_DRIVE_ROOT])
    })
  })

  it('shows a lock icon and ignores close gestures for locked tabs', async () => {
    const user = userEvent.setup()
    await renderNavigation()
    await openNewLeftTab(user)
    const lockedId = leftTabs()[0].id
    act(() => usePanesStore.getState().setTabLocked('left', lockedId, true))

    expect(within(leftTabGroup()).getByLabelText(/Locked tab/)).toBeInTheDocument()
    const closeButtons = within(leftTabGroup()).getAllByRole('button', { name: /Close tab/ })
    expect(closeButtons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Close tab C: in Left pane',
    ])
    await clickLeftTab(user, '[MouseMiddle]')
    expect(leftTabPaths()).toEqual([OMEGA_HOME, C_DRIVE_ROOT])
  })

  it('moves a tab from its context menu without changing the active listing', async () => {
    const user = userEvent.setup()
    await renderNavigation()

    await openNewLeftTab(user)
    await waitFor(() => expect(leftTabPaths()).toEqual([OMEGA_HOME, C_DRIVE_ROOT]))
    const [first, second] = leftTabs().map((tab) => tab.id)

    await clickLeftTab(user, '[MouseRight]')
    await user.click(await screen.findByRole('menuitem', { name: 'Move tab right' }))

    await waitFor(() => {
      expect(leftTabs().map((tab) => tab.id)).toEqual([second, first])
      expect(usePanesStore.getState().panes.left.path).toBe(C_DRIVE_ROOT)
    })
  })

  it('opens new tabs at the root of the current drive from the button and Ctrl+T', async () => {
    const user = userEvent.setup()
    await renderNavigation()

    await openNewLeftTab(user)
    await waitFor(() => expect(usePanesStore.getState().panes.left.path).toBe(C_DRIVE_ROOT))
    expect(leftTabPaths()).toEqual([OMEGA_HOME, C_DRIVE_ROOT])

    screen.getByLabelText(LEFT_PANE_LABEL).focus()
    await user.keyboard('{Control>}t{/Control}')
    await waitFor(() => expect(leftTabPaths()).toEqual([OMEGA_HOME, C_DRIVE_ROOT, C_DRIVE_ROOT]))
  })

  it('clones a tab from its context menu', async () => {
    const user = userEvent.setup()
    await renderNavigation()

    await clickLeftTab(user, '[MouseRight]')
    await user.click(await screen.findByRole('menuitem', { name: 'Clone tab' }))

    await waitFor(() => {
      const pane = useTabsStore.getState().panes.left
      expect(pane.tabs.map((tab) => tab.path)).toEqual([OMEGA_HOME, OMEGA_HOME])
      expect(pane.activeTabIndex).toBe(1)
    })
    await waitForRowInPane(LEFT_PANE_LABEL, 'Documents')
  })

  it('opens a folder in a new tab on middle-click', async () => {
    const user = userEvent.setup()
    await renderNavigation()
    const documents = requireRowInPane(LEFT_PANE_LABEL, 'Documents')

    await user.pointer({ keys: '[MouseMiddle]', target: documents })

    await waitFor(() => {
      expect(leftTabPaths()).toEqual([OMEGA_HOME, DOCUMENTS_PATH])
    })
  })

  it('restores a prior multi-tab session on startup', async () => {
    const session: SessionState = {
      activePane: 'right',
      leftPath: OMEGA_HOME,
      rightPath: PROJECTS_ROOT,
      left: {
        activeTabIndex: 1,
        tabs: [
          sessionTab(OMEGA_HOME),
          sessionTab(C_DRIVE_ROOT, { sortKey: 'size', sortDirection: 'desc', locked: true }),
        ],
      },
      right: { activeTabIndex: 0, tabs: [sessionTab(PROJECTS_ROOT)] },
    }
    installDefaults()
    ipc.override('load_session', session)
    renderApp()

    await waitFor(() => {
      expect(leftTabPaths()).toEqual([OMEGA_HOME, C_DRIVE_ROOT])
    })
    expect(useTabsStore.getState().panes.left.activeTabIndex).toBe(1)

    await waitFor(() => {
      expect(screen.getByLabelText('Left pane path')).toBeInTheDocument()
    })
  })

  it('applies an incremental add patch without a full reload', async () => {
    const baseline = sessionBaseline({ sessionId: ADD_PATCH_SESSION_ID })
    primeSessionListing(baseline)
    renderApp()
    await waitForRowInPane(LEFT_PANE_LABEL, 'Documents')

    emitSessionDelta({
      baseline: baseline,
      entries: [...rootEntries, brandNewEntry],
      delta: { kind: 'inserted', rowIndex: rootEntries.length, entry: brandNewEntry },
    })

    await waitForRowInPane(LEFT_PANE_LABEL, 'Brand-New')
  })

  it('applies an incremental remove patch', async () => {
    const baseline = sessionBaseline({ sessionId: REMOVE_PATCH_SESSION_ID })
    primeSessionListing(baseline)
    renderApp()
    await waitForRowInPane(LEFT_PANE_LABEL, 'Media')

    emitSessionDelta({
      baseline: baseline,
      entries: rootEntries.filter((entry) => entry.path !== MEDIA_PATH),
      delta: {
        kind: 'removed',
        rowIndex: rootEntries.findIndex((entry) => entry.path === MEDIA_PATH),
        path: MEDIA_PATH,
      },
    })

    await waitFor(() => {
      expect(getRowInPane(LEFT_PANE_LABEL, 'Media')).toBeFalsy()
    })
  })

  it('pauses patch reflow while the user is typing a filter', async () => {
    await renderNavigation()

    act(() => {
      usePanesStore.getState().setFilterDraft('left', 'Do')
    })

    act(() => {
      ipc.emit('dir://patch', {
        tabId: leftTabs()[0].id,
        path: OMEGA_HOME,
        reason: 'watch',
        changed: [{ path: brandNewEntry.path, entry: brandNewEntry }],
        removed: [],
      })
    })

    expect(getRowInPane(LEFT_PANE_LABEL, 'Brand-New')).toBeFalsy()
  })
})
