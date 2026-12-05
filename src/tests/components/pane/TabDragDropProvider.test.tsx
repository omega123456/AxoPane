import { dndKitHandlers } from '@/tests/utils/dnd-kit'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTabsStore } from '@/stores/tabs-store'
import { TabDragDropProvider } from '@/components/pane/TabDragDropProvider'
import type { PaneId } from '@/types/pane'
import { requireDefined, requireHtmlElement } from '@/tests/utils/assertions'
import { withDocumentZoom, type Restore } from '@/tests/utils/dom-stubs'
import { renderApp } from '@/tests/utils/render-app'

type ProjectedTabs = { left: string[]; right: string[] }

type DragEventSpec = {
  sourcePaneId: PaneId
  sourceTabId: string
  targetPaneId: PaneId | null
  projected: ProjectedTabs
  canceled?: boolean
}

function operation(paneId: PaneId, id: string) {
  return { data: { paneId }, group: paneId, id: id }
}

function dragEvent(spec: DragEventSpec) {
  const target = spec.targetPaneId
  return {
    canceled: spec.canceled ?? false,
    operation: {
      projected: spec.projected,
      source: operation(spec.sourcePaneId, spec.sourceTabId),
      target: target ? operation(target, `target-${target}`) : null,
    },
    preventDefault: vi.fn(),
    suspend: vi.fn(() => ({ resume: vi.fn() })),
  }
}

async function addLeftTab() {
  const user = userEvent.setup()
  const leftPane = await screen.findByRole('group', { name: 'Left pane tabs' })
  const initialPath = useTabsStore.getState().panes.left.tabs[0].path
  await user.click(within(leftPane).getByRole('button', { name: 'New tab in Left pane' }))
  await waitFor(() =>
    expect(useTabsStore.getState().panes.left.tabs.map((tab) => tab.path)).toEqual([
      initialPath,
      initialPath,
    ]),
  )
}

let restoreZoom: Restore = () => {}

describe('TabDragDropProvider', () => {
  beforeEach(() => {
    dndKitHandlers.current = {}
  })

  afterEach(() => {
    restoreZoom()
  })

  it('keeps a short primary-pointer gesture as a normal tab click', async () => {
    const user = userEvent.setup()
    renderApp()
    await addLeftTab()

    const leftPane = await screen.findByRole('group', { name: 'Left pane tabs' })
    const tabs = within(leftPane).getAllByRole('tab')
    await user.click(tabs[0])
    expect(useTabsStore.getState().panes.left.activeTabIndex).toBe(0)
  })

  it('counter-scales drag feedback while app zoom is active, then restores it', async () => {
    renderApp()
    await addLeftTab()
    restoreZoom = withDocumentZoom('0.8')
    const sourceTab = useTabsStore.getState().panes.left.tabs[0]
    const source = document.querySelector<HTMLElement>(`[data-tab-label-id="${sourceTab.id}"]`)
    const feedback = requireHtmlElement(source?.parentElement, 'tab feedback element')
    feedback.setAttribute('data-dnd-dragging', '')

    await act(async () =>
      dndKitHandlers.current.onDragStart(
        dragEvent({
          sourcePaneId: 'left',
          sourceTabId: sourceTab.id,
          targetPaneId: 'left',
          projected: {
            left: useTabsStore.getState().panes.left.tabs.map((tab) => tab.id),
            right: [],
          },
        }),
      ),
    )
    expect(feedback.style.zoom).toBe('1.25')

    feedback.removeAttribute('data-dnd-dragging')
    await waitFor(() => expect(feedback.style.zoom).toBe(''))
  })

  it('previews then commits a valid same-pane move without changing tabs during hover', async () => {
    renderApp()
    await addLeftTab()
    const [firstTab, secondTab] = useTabsStore.getState().panes.left.tabs
    const projected = {
      left: [secondTab.id, firstTab.id],
      right: useTabsStore.getState().panes.right.tabs.map((tab) => tab.id),
    }

    await act(async () =>
      dndKitHandlers.current.onDragStart(
        dragEvent({
          sourcePaneId: 'left',
          sourceTabId: firstTab.id,
          targetPaneId: 'left',
          projected: projected,
        }),
      ),
    )
    await act(async () =>
      dndKitHandlers.current.onDragOver(
        dragEvent({
          sourcePaneId: 'left',
          sourceTabId: firstTab.id,
          targetPaneId: 'left',
          projected: projected,
        }),
      ),
    )
    expect(useTabsStore.getState().panes.left.tabs.map((tab) => tab.id)).toEqual([
      firstTab.id,
      secondTab.id,
    ])

    await act(async () =>
      dndKitHandlers.current.onDragEnd(
        dragEvent({
          sourcePaneId: 'left',
          sourceTabId: firstTab.id,
          targetPaneId: 'left',
          projected: projected,
        }),
      ),
    )
    await waitFor(() =>
      expect(useTabsStore.getState().panes.left.tabs.map((tab) => tab.id)).toEqual(projected.left),
    )
  })

  it('rejects a last-tab cross-pane target and leaves canonical tabs unchanged', async () => {
    act(() => {
      useTabsStore.getState().reset()
      render(
        <TabDragDropProvider>
          <div />
        </TabDragDropProvider>,
      )
    })
    const sourceTab = useTabsStore.getState().panes.left.tabs[0]
    const before = structuredClone(useTabsStore.getState().panes)
    const event = dragEvent({
      sourcePaneId: 'left',
      sourceTabId: sourceTab.id,
      targetPaneId: 'right',
      projected: {
        left: [],
        right: [...before.right.tabs.map((tab) => tab.id), sourceTab.id],
      },
    })

    act(() => dndKitHandlers.current.onDragOver(event))
    expect(event.preventDefault.mock.calls).toEqual([[]])

    act(() => dndKitHandlers.current.onDragEnd(event))
    expect(useTabsStore.getState().panes.left.tabs).toEqual(before.left.tabs)
    expect(useTabsStore.getState().panes.right.tabs).toEqual(before.right.tabs)
  })

  it('restores the source label focus after an invalid release', async () => {
    renderApp()
    const source = await within(
      await screen.findByRole('group', { name: 'Left pane tabs' }),
    ).findByRole('tab')
    const sourceTabId = requireDefined(source.dataset.tabLabelId, 'source tab label id')
    source.focus()
    const event = dragEvent({
      sourcePaneId: 'left',
      sourceTabId: sourceTabId,
      targetPaneId: 'right',
      projected: {
        left: [],
        right: [...useTabsStore.getState().panes.right.tabs.map((tab) => tab.id), sourceTabId],
      },
    })

    await act(async () => dndKitHandlers.current.onDragStart(event))
    await act(async () => dndKitHandlers.current.onDragOver(event))
    await act(async () => dndKitHandlers.current.onDragEnd(event))

    expect(source).toHaveFocus()
  })

  it('cancels an outside drop without changing tabs', async () => {
    renderApp()
    await addLeftTab()
    const sourceTab = useTabsStore.getState().panes.left.tabs[0]
    const before = useTabsStore.getState().panes.left.tabs
    const source = document.querySelector<HTMLElement>(`[data-tab-label-id="${sourceTab.id}"]`)
    expect(source).not.toBeNull()
    source?.focus()

    await act(async () =>
      dndKitHandlers.current.onDragStart(
        dragEvent({
          sourcePaneId: 'left',
          sourceTabId: sourceTab.id,
          targetPaneId: 'left',
          projected: { left: before.map((tab) => tab.id), right: [] },
        }),
      ),
    )
    await act(async () =>
      dndKitHandlers.current.onDragEnd(
        dragEvent({
          sourcePaneId: 'left',
          sourceTabId: sourceTab.id,
          targetPaneId: null,
          projected: { left: before.map((tab) => tab.id), right: [] },
          canceled: true,
        }),
      ),
    )
    expect(useTabsStore.getState().panes.left.tabs).toEqual(before)
    expect(source).toHaveFocus()
  })

  it('restores the React-owned tab before committing a cross-pane optimistic move', async () => {
    renderApp()
    await addLeftTab()
    const sourceTab = useTabsStore.getState().panes.left.tabs[0]
    const rightTabIds = useTabsStore.getState().panes.right.tabs.map((tab) => tab.id)
    const projected = {
      left: [useTabsStore.getState().panes.left.tabs[1].id],
      right: [...rightTabIds, sourceTab.id],
    }

    await act(async () =>
      dndKitHandlers.current.onDragStart(
        dragEvent({
          sourcePaneId: 'left',
          sourceTabId: sourceTab.id,
          targetPaneId: 'right',
          projected: projected,
        }),
      ),
    )
    const dragOverEvent = dragEvent({
      sourcePaneId: 'left',
      sourceTabId: sourceTab.id,
      targetPaneId: 'right',
      projected: projected,
    })
    await act(async () => dndKitHandlers.current.onDragOver(dragOverEvent))
    expect(dragOverEvent.preventDefault).not.toHaveBeenCalled()
    const sourceElement = requireHtmlElement(
      document.querySelector(`[data-tab-id="${sourceTab.id}"]`),
      'source tab element',
    )
    const rightStrip = document.querySelector('[data-tab-strip="right"]')
    const placeholder = document.createElement('div')
    placeholder.dataset.dndPlaceholder = 'hidden'
    rightStrip?.append(sourceElement, placeholder)

    const event = dragEvent({
      sourcePaneId: 'left',
      sourceTabId: sourceTab.id,
      targetPaneId: 'right',
      projected: projected,
    })
    const rightInitialPath = useTabsStore.getState().panes.right.tabs[0].path
    await act(async () => dndKitHandlers.current.onDragEnd(event))
    expect(event.suspend).not.toHaveBeenCalled()
    expect(useTabsStore.getState().panes.right.tabs.map((tab) => tab.path)).toEqual([
      rightInitialPath,
      sourceTab.path,
    ])
    const destinationTabId = useTabsStore.getState().panes.right.tabs[1].id
    await waitFor(() =>
      expect(document.querySelector(`[data-tab-label-id="${destinationTabId}"]`)).toHaveFocus(),
    )
  })
})
