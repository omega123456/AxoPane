import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { WorkspaceLayout } from '@/components/shell/WorkspaceLayout'
import type { PaneMode } from '@/lib/types/ipc'
import { useLayoutStore } from '@/stores/layout-store'
import { spyOnCommand } from '@/tests/ipc-mock'
import { requireElement } from '@/tests/utils/assertions'
import { resetAppStores } from '@/tests/utils/stores'

const RESIZED_TREE_WIDTH_PX = 258
const MAX_TREE_WIDTH_PX = 480
const PANE_GRID_LEFT_PX = 100
const PANE_GRID_WIDTH_PX = 800
const SHIFTED_PANE_SPLIT = 0.4
const DEFAULT_PANE_SPLIT = 0.5
const NUDGED_PANE_SPLIT = 0.52

function mockRect(element: Element, left: number, width: number) {
  element.getBoundingClientRect = () => ({
    left: left,
    width: width,
    top: 0,
    right: left + width,
    bottom: 0,
    x: left,
    y: 0,
    height: 0,
    toJSON: () => {},
  })
}

function renderLayout(mode: PaneMode = 'dual') {
  resetAppStores()
  useLayoutStore.setState({ defaultPaneMode: mode })

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceLayout />
    </QueryClientProvider>,
  )
}

describe('WorkspaceLayout', () => {
  it('resizes the folder tree by the drag distance and persists the result', async () => {
    const saveConfig = spyOnCommand('save_config')
    renderLayout()

    const handle = screen.getByRole('separator', { name: 'Resize folder tree' })

    // Grabbing away from the edge must not jump: only the movement delta applies.
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 260 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 306 })
    expect(useLayoutStore.getState().treeWidthPx).toBe(RESIZED_TREE_WIDTH_PX)

    fireEvent.pointerUp(handle, { pointerId: 1 })
    await waitFor(() => expect(saveConfig).toHaveBeenCalled())
  })

  it('clamps the tree width to its maximum while dragging', () => {
    renderLayout()
    const handle = screen.getByRole('separator', { name: 'Resize folder tree' })

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 0 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 1500 })
    expect(useLayoutStore.getState().treeWidthPx).toBe(MAX_TREE_WIDTH_PX)
  })

  it('resizes the pane split by the drag distance over the pane width', () => {
    renderLayout()
    // Each pane card sits in a wrapper that also holds its active rule.
    const grid = requireElement(
      document.querySelector('[data-pane-id="left"]')?.parentElement?.parentElement,
      'pane grid',
    )
    mockRect(grid, PANE_GRID_LEFT_PX, PANE_GRID_WIDTH_PX)
    const handle = screen.getByRole('separator', { name: 'Resize panes' })

    // Move 80px left across an 800px pane row → split shifts by 0.1 from 0.5.
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 500 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 420 })
    expect(useLayoutStore.getState().paneSplit).toBeCloseTo(SHIFTED_PANE_SPLIT)
  })

  it('keeps the split unchanged when the pane row has no measurable width', () => {
    renderLayout()
    // Each pane card sits in a wrapper that also holds its active rule.
    const grid = requireElement(
      document.querySelector('[data-pane-id="left"]')?.parentElement?.parentElement,
      'pane grid',
    )
    mockRect(grid, 0, 0)
    const handle = screen.getByRole('separator', { name: 'Resize panes' })

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 200 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 400 })
    expect(useLayoutStore.getState().paneSplit).toBe(DEFAULT_PANE_SPLIT)
  })

  it('nudges the split with the keyboard', () => {
    renderLayout()
    const handle = screen.getByRole('separator', { name: 'Resize panes' })
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(useLayoutStore.getState().paneSplit).toBeCloseTo(NUDGED_PANE_SPLIT)
  })

  it('marks only the active pane with the accent rule', () => {
    renderLayout()

    const rules = screen.getAllByTestId('active-pane-rule')
    expect(
      rules.map((rule) =>
        rule.parentElement?.querySelector('[data-pane-id]')?.getAttribute('data-pane-id'),
      ),
    ).toEqual(['left'])
  })

  it('renders a single pane without a pane divider in single mode', () => {
    renderLayout('single')

    expect(screen.queryByRole('separator', { name: 'Resize panes' })).not.toBeInTheDocument()
    expect(screen.getByRole('separator', { name: 'Resize folder tree' })).toBeInTheDocument()
  })
})
