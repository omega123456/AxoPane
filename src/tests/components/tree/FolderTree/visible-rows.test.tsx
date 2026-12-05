import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { FolderTree } from '@/components/tree/FolderTree'
import { stubNavigatorPlatform } from '@/tests/utils/dom-stubs'
import { setPaneState } from '@/tests/utils/stores'
import { treeNode } from '@/tests/utils/tree-fixtures'
import {
  addTreeNodes,
  expandedRoot,
  patchedTreeNode,
  resetFolderTreeTestStores,
  seedMacVolumes,
  seedVolumes,
  treeRow,
} from './folder-tree-helpers'

describe('FolderTree visible rows', () => {
  beforeEach(() => {
    resetFolderTreeTestStores()
  })

  it('renders every visible row in depth-first order, then the trash and other volumes', async () => {
    const user = userEvent.setup()
    seedVolumes()
    setPaneState('left', { path: 'C:\\aa\\bb' })
    addTreeNodes(
      expandedRoot('C:\\', ['C:\\aa', 'C:\\cc']),
      treeNode('C:\\aa', { parentPath: 'C:\\', children: ['C:\\aa\\bb'], expanded: true }),
      treeNode('C:\\aa\\bb', { parentPath: 'C:\\aa' }),
      treeNode('C:\\cc', { parentPath: 'C:\\' }),
    )

    const { container } = render(<FolderTree />)
    await screen.findByText('bb', { selector: 'span' })

    const order = Array.from(container.querySelectorAll('[data-tree-row]')).map((row) =>
      row.getAttribute('data-tree-row'),
    )
    // cc is off the active path, so it folds into one row until revealed.
    expect(order).toEqual(['C:\\', 'C:\\aa', 'C:\\aa\\bb', 'trash', 'E:\\', 'Z:\\'])

    await user.click(screen.getByRole('button', { name: '1 other folder' }))

    const revealed = Array.from(container.querySelectorAll('[data-tree-row]')).map((row) =>
      row.getAttribute('data-tree-row'),
    )
    expect(revealed).toEqual(['C:\\', 'C:\\aa', 'C:\\aa\\bb', 'C:\\cc', 'trash', 'E:\\', 'Z:\\'])
  })

  it('removes collapsed descendants and keeps the pinned overlay out of the macOS scrollbar lane', async () => {
    const user = userEvent.setup()
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedVolumes()
    addTreeNodes(
      expandedRoot('C:\\', ['C:\\aa', 'C:\\cc']),
      treeNode('C:\\aa', { parentPath: 'C:\\', children: ['C:\\aa\\bb'], expanded: true }),
      treeNode('C:\\aa\\bb', { parentPath: 'C:\\aa' }),
      treeNode('C:\\cc', { parentPath: 'C:\\' }),
    )

    render(<FolderTree />)
    expect(await screen.findByText('bb', { selector: 'span' })).toBeInTheDocument()

    const scroll = screen.getByTestId('folder-tree-scroll')
    expect(scroll).toHaveClass('overflow-x-hidden', 'overflow-y-auto', 'overscroll-contain')
    expect(treeRow('Windows (C:)').parentElement).toHaveClass('inset-x-0')

    await user.click(within(treeRow('Windows (C:)')).getByRole('button', { name: /Toggle/ }))

    await waitFor(() => {
      expect(screen.queryByText('aa', { selector: 'span' })).not.toBeInTheDocument()
      expect(screen.queryByText('bb', { selector: 'span' })).not.toBeInTheDocument()
    })
    expect(treeRow('USB Stick (E:)')).toBeInTheDocument()
  })

  it('does not leave /Volumes descendants painted over trash or removable rows on macOS', async () => {
    const user = userEvent.setup()
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedMacVolumes()
    addTreeNodes(
      expandedRoot('/', ['/Volumes', '/var']),
      treeNode('/Volumes', {
        parentPath: '/',
        children: ['/Volumes/AxoPane', '/Volumes/Untitled'],
      }),
      treeNode('/Volumes/AxoPane', { parentPath: '/Volumes' }),
      patchedTreeNode('/Volumes/Untitled', { children: [], expanded: false, loaded: true }),
      treeNode('/var', { parentPath: '/' }),
    )

    render(<FolderTree />)
    expect(screen.queryByText('AxoPane', { selector: 'span' })).not.toBeInTheDocument()

    await user.click(within(treeRow('Volumes')).getByRole('button', { name: /Toggle/ }))

    expect(await screen.findByText('AxoPane', { selector: 'span' })).toBeInTheDocument()
    expect(
      screen.getAllByText('Untitled', { selector: 'span' }).map((node) => node.textContent),
    ).toEqual(['Untitled'])

    await user.click(within(treeRow('Volumes')).getByRole('button', { name: /Toggle/ }))

    await waitFor(() => {
      expect(screen.queryByText('AxoPane', { selector: 'span' })).not.toBeInTheDocument()
      expect(
        screen.getAllByText('Untitled', { selector: 'span' }).map((node) => node.textContent),
      ).toEqual(['Untitled'])
    })
    expect(treeRow('Trash').parentElement).toHaveClass('bg-light-base', 'overflow-hidden')
    expect(treeRow('Untitled').parentElement).toHaveClass('bg-light-base', 'overflow-hidden')
  })

  it('folds the middle of a very deep path into one row that reveals it', async () => {
    const user = userEvent.setup()
    seedVolumes()
    const names = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8']
    const chain = names.reduce<string[]>(
      (paths, name) => [...paths, `${paths[paths.length - 1].replace(/\\$/, '')}\\${name}`],
      ['C:\\'],
    )
    const [rootPath, ...folderPaths] = chain
    const folderNodes = folderPaths.map((path, index) => {
      const parentPath = chain[index]
      const childPath = folderPaths[index + 1]
      return treeNode(path, {
        parentPath: parentPath,
        children: childPath ? [childPath] : [],
        expanded: childPath !== undefined,
      })
    })
    setPaneState('left', { path: chain[chain.length - 1] })
    addTreeNodes(expandedRoot(rootPath, [folderPaths[0]]), ...folderNodes)

    render(<FolderTree />)
    const levels = await screen.findByRole('button', { name: '2 levels hidden' })
    expect(levels).toHaveAttribute('title', 'l3 › l4')
    expect(screen.queryByText('l3', { selector: 'span' })).not.toBeInTheDocument()

    await user.click(levels)

    expect(await screen.findByText('l3', { selector: 'span' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /levels hidden/ })).not.toBeInTheDocument()
  })
})
