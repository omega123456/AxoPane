import { createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, onTestFinished, vi } from 'vitest'
import { TreeNode, type TreeRowActions } from '@/components/tree/TreeNode'
import { useDragStore } from '@/stores/drag-store'
import { requireDefined, requireElement } from '@/tests/utils/assertions'
import { stubNavigatorPlatform } from '@/tests/utils/dom-stubs'
import { TEST_ROOT } from '@/tests/utils/fixture-constants'
import { resetAppStores } from '@/tests/utils/stores'
import { treeNode } from '@/tests/utils/tree-fixtures'

const ROOT_NODE = treeNode(TEST_ROOT, { expanded: true })

beforeEach(() => {
  resetAppStores()
})

/** A dragLeave event with a reliably-set `relatedTarget` (fireEvent init leaves it read-only/null). */
function dragLeaveTo(row: HTMLElement, relatedTarget: Element) {
  const event = createEvent.dragLeave(row)
  Object.defineProperty(event, 'relatedTarget', { value: relatedTarget })
  return event
}

function treeRowActions(overrides: Partial<TreeRowActions> = {}): TreeRowActions {
  return {
    onToggle: vi.fn(),
    onNavigate: vi.fn(),
    onOpenTab: vi.fn(),
    onContextMenu: vi.fn(),
    ...overrides,
  }
}

describe('TreeNode', () => {
  it('renders the node label and marks the current node opaque when pinned', () => {
    const { rerender } = render(
      <TreeNode node={ROOT_NODE} depth={0} isCurrent actions={treeRowActions()} />,
    )
    const label = screen.getByText('root')
    expect(label).toBeInTheDocument()
    // Current + in-flow uses the subtle hover fill plus the accent pill.
    expect(label.closest('[data-tree-row]')?.className).toContain(
      'bg-light-hover dark:bg-dark-hover',
    )

    // Current + pinned swaps to the opaque stand-in so rows scrolling under it
    // don't bleed through.
    rerender(<TreeNode node={ROOT_NODE} depth={0} isCurrent isPinned actions={treeRowActions()} />)
    expect(screen.getByText('root').closest('[data-tree-row]')?.className).toContain(
      'bg-light-tree-current',
    )
  })

  it('expands and navigates through the stable actions', async () => {
    const user = userEvent.setup()
    const actions = treeRowActions()
    render(<TreeNode node={ROOT_NODE} depth={0} isCurrent actions={actions} />)

    await user.click(screen.getByRole('button', { name: 'Toggle root' }))
    expect(actions.onToggle).toHaveBeenCalledWith(TEST_ROOT)

    await user.click(screen.getByText('root'))
    expect(actions.onNavigate).toHaveBeenCalledWith(TEST_ROOT)
  })

  it('opens a node in a new tab via middle-click', async () => {
    const user = userEvent.setup()
    const actions = treeRowActions()
    render(<TreeNode node={ROOT_NODE} depth={0} isCurrent={false} actions={actions} />)

    await user.pointer({ keys: '[MouseMiddle]', target: screen.getByText('root') })
    expect(actions.onOpenTab).toHaveBeenCalledWith(TEST_ROOT)
  })

  it('opens a node in a new tab when middle-clicking its icon', async () => {
    const user = userEvent.setup()
    const actions = treeRowActions()
    render(<TreeNode node={ROOT_NODE} depth={0} isCurrent={false} actions={actions} />)

    const button = requireDefined(screen.getByText('root').closest('button'), 'tree node button')
    const icon = requireElement(button.querySelector('svg'), 'tree node icon')
    await user.pointer({ keys: '[MouseMiddle]', target: icon })
    expect(actions.onOpenTab).toHaveBeenCalledWith(TEST_ROOT)
  })

  it('suppresses middle-click autoscroll so the auxclick gesture can fire', () => {
    render(<TreeNode node={ROOT_NODE} depth={0} isCurrent={false} actions={treeRowActions()} />)

    const label = requireDefined(screen.getByText('root').closest('button'), 'tree node button')
    const prevented = !fireEvent.mouseDown(label, { button: 1 })
    expect(prevented).toBe(true)

    // Left-button mousedown must not be prevented (preserves focus/click).
    const leftAllowed = fireEvent.mouseDown(label, { button: 0 })
    expect(leftAllowed).toBe(true)
  })

  it('highlights on a valid drag-over and clears only when the pointer truly leaves', () => {
    useDragStore.getState().begin({
      kind: 'file-transfer',
      sourcePaneId: 'left',
      sourceDir: 'C:\\other',
      items: [{ id: 'a', name: 'A', path: 'C:\\other\\A', isDir: false, sizeBytes: 1 }],
    })
    render(<TreeNode node={ROOT_NODE} depth={0} isCurrent={false} actions={treeRowActions()} />)
    const row = screen.getByRole('treeitem')

    fireEvent.dragOver(row, { dataTransfer: { dropEffect: '' } })
    expect(row).toHaveClass('ring-light-accent dark:ring-dark-accent')

    // Moving onto a child element inside the row is not a leave.
    fireEvent(row, dragLeaveTo(row, within(row).getAllByRole('button')[0]))
    expect(row).toHaveClass('ring-light-accent dark:ring-dark-accent')

    fireEvent(row, dragLeaveTo(row, document.body))
    expect(row).not.toHaveClass('ring-light-accent dark:ring-dark-accent')

    useDragStore.getState().end()
  })

  it('ignores a drag-over when nothing is being dragged', () => {
    useDragStore.getState().end()
    render(<TreeNode node={ROOT_NODE} depth={0} isCurrent={false} actions={treeRowActions()} />)
    const row = screen.getByRole('treeitem')

    fireEvent.dragOver(row)
    expect(row).not.toHaveClass('ring-light-accent dark:ring-dark-accent')
  })

  it('reads macOS drop modifiers when computing the drop effect', () => {
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    useDragStore.getState().begin({
      kind: 'file-transfer',
      sourcePaneId: 'left',
      sourceDir: 'C:\\other',
      items: [{ id: 'a', name: 'A', path: 'C:\\other\\A', isDir: false, sizeBytes: 1 }],
    })
    render(<TreeNode node={ROOT_NODE} depth={0} isCurrent={false} actions={treeRowActions()} />)
    const row = screen.getByRole('treeitem')

    fireEvent.dragOver(row, { altKey: true, dataTransfer: { dropEffect: '' } })
    expect(row).toHaveClass('ring-light-accent dark:ring-dark-accent')

    useDragStore.getState().end()
  })

  it('opens the context menu through the stable action', () => {
    const actions = treeRowActions()
    render(<TreeNode node={ROOT_NODE} depth={0} isCurrent={false} actions={actions} />)

    fireEvent.contextMenu(screen.getByRole('treeitem'))
    expect(actions.onContextMenu).toHaveBeenCalledWith(
      expect.objectContaining({ path: TEST_ROOT }),
      expect.anything(),
    )
  })
})
