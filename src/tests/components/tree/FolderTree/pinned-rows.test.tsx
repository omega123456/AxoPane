import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { FolderTree } from '@/components/tree/FolderTree'
import { stubNavigatorPlatform } from '@/tests/utils/dom-stubs'
import { setPaneState } from '@/tests/utils/stores'
import { treeNode } from '@/tests/utils/tree-fixtures'
import {
  SCROLL_PAST_CHAIN_PX,
  addTreeNodes,
  expandedRoot,
  expectPinnedRowsStackedDownward,
  pinnedRows,
  resetFolderTreeTestStores,
  scrollTreeTo,
  seedVolumes,
} from './folder-tree-helpers'

describe('FolderTree pinned ancestor rows', () => {
  beforeEach(() => {
    resetFolderTreeTestStores()
  })

  it('pins the ancestor chain of the active node once scrolled past, leaving siblings unpinned', async () => {
    seedVolumes()
    setPaneState('left', { path: 'C:\\aa\\bb' })
    addTreeNodes(
      expandedRoot('C:\\', ['C:\\aa', 'C:\\cc']),
      treeNode('C:\\aa', { parentPath: 'C:\\', children: ['C:\\aa\\bb'], expanded: true }),
      treeNode('C:\\cc', { parentPath: 'C:\\' }),
      treeNode('C:\\aa\\bb', { parentPath: 'C:\\aa' }),
    )

    render(<FolderTree />)
    await screen.findByText('aa', { selector: 'span' })

    // Nothing is pinned until the chain is actually scrolled past.
    expect(pinnedRows()).toHaveLength(0)

    scrollTreeTo(SCROLL_PAST_CHAIN_PX)

    const pinned = pinnedRows()
    expect(pinned.map((row) => row.textContent)).toEqual(['Windows (C:)', 'aa', 'bb'])

    // Unrelated sibling `cc` is never pinned.
    expect(pinned.some((row) => within(row).queryByText('cc'))).toBe(false)

    expectPinnedRowsStackedDownward(pinned)

    // The pinned current row (bb) uses the opaque stand-in, not the translucent
    // selection tint, so rows scrolling underneath don't bleed through.
    const bbPinned = pinned[2]
    expect(within(bbPinned).getByText('bb').closest('[data-tree-row]')?.className).toContain(
      'bg-light-tree-current',
    )
  })

  it('keeps pinned rows out of the macOS overlay-scrollbar lane', async () => {
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedVolumes()
    setPaneState('left', { path: 'C:\\aa' })
    addTreeNodes(expandedRoot('C:\\', ['C:\\aa']), treeNode('C:\\aa', { parentPath: 'C:\\' }))

    render(<FolderTree />)
    await screen.findByText('aa', { selector: 'span' })
    scrollTreeTo(SCROLL_PAST_CHAIN_PX)

    const pinnedOverlay = pinnedRows()[0]?.parentElement
    expect(pinnedOverlay).toHaveClass('right-3')
  })

  it('gives every ancestor a distinct pinned slot when many levels are revealed in one jump', async () => {
    // Regression: navigating straight to a deeply nested path reveals every
    // ancestor's tree node in a single state update. Once scrolled past, each
    // pins to its own slot with a strictly increasing offset and z-index so
    // deeper rows never visually collapse onto shallower ones.
    seedVolumes()
    const deepPath = 'C:\\a\\b\\c\\d\\e'
    setPaneState('left', { path: deepPath })
    addTreeNodes(
      expandedRoot('C:\\', ['C:\\a']),
      treeNode('C:\\a', { parentPath: 'C:\\', children: ['C:\\a\\b'], expanded: true }),
      treeNode('C:\\a\\b', { parentPath: 'C:\\a', children: ['C:\\a\\b\\c'], expanded: true }),
      treeNode('C:\\a\\b\\c', {
        parentPath: 'C:\\a\\b',
        children: ['C:\\a\\b\\c\\d'],
        expanded: true,
      }),
      treeNode('C:\\a\\b\\c\\d', {
        parentPath: 'C:\\a\\b\\c',
        children: ['C:\\a\\b\\c\\d\\e'],
        expanded: true,
      }),
      treeNode(deepPath, { parentPath: 'C:\\a\\b\\c\\d' }),
    )

    render(<FolderTree />)
    await screen.findByText('e', { selector: 'span' })

    scrollTreeTo(SCROLL_PAST_CHAIN_PX)

    // The band is capped: the volume root plus the nearest three path folders.
    const pinned = pinnedRows()
    expect(pinned.map((row) => row.textContent)).toEqual(['Windows (C:)', 'c', 'd', 'e'])
    // Pinned rows are visual copies, hidden from assistive tech.
    expect(pinned[0].parentElement).toHaveAttribute('aria-hidden', 'true')

    expectPinnedRowsStackedDownward(pinned)
  })
})
