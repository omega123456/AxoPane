import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest'
import { GraphicalSortBar } from '@/components/pane/GraphicalSortBar'
import { usePanesStore } from '@/stores/panes-store'
import type { PaneState } from '@/types/pane'
import { createPane } from '@/stores/panes/pane-state'
import { stubStoreAction, resetAppStores } from '@/tests/utils/stores'

const pane: PaneState = createPane('left', 'Left pane')

describe('GraphicalSortBar', () => {
  beforeEach(() => resetAppStores())

  it('uses the existing pane sort action for field and direction choices', async () => {
    const user = userEvent.setup()
    const setSort = vi.fn(() => Promise.resolve())
    onTestFinished(stubStoreAction(usePanesStore, 'setSort', setSort))
    render(<GraphicalSortBar pane={pane} />)

    await user.click(screen.getByRole('button', { name: 'Sort field: Name' }))
    await user.click(screen.getByRole('menuitemradio', { name: 'Size' }))
    expect(setSort).toHaveBeenCalledWith('left', 'size')
    await user.click(screen.getByRole('button', { name: 'Sort direction: Ascending' }))
    await user.click(screen.getByRole('menuitemradio', { name: 'Descending' }))
    expect(setSort).toHaveBeenCalledWith('left', 'name')
  })
})
