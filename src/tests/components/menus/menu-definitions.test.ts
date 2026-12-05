import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildContextMenuContent,
  describeMenuTarget,
  resolveMenuTarget,
} from '@/components/menus/menu-definitions'
import { usePanesStore } from '@/stores/panes-store'
import { directoryEntry } from '@/tests/utils/entry-fixtures'
import { resetAppStores, selectEntries, setPaneState } from '@/tests/utils/stores'
import { volumeInfo } from '@/tests/utils/volume-fixtures'

const folderEntry = directoryEntry('C:\\Users\\Omega\\Documents', { id: 'docs', itemCount: 3 })

const fileEntry = {
  ...folderEntry,
  id: 'report',
  name: 'Report.txt',
  path: 'C:\\Users\\Omega\\Report.txt',
  isDir: false,
  typeLabel: 'TXT file',
}

describe('menu definitions', () => {
  beforeEach(() => {
    resetAppStores()
  })

  it('resolves multi-select targets when the right-clicked entry is inside the current selection', () => {
    selectEntries('left', [folderEntry.id, fileEntry.id])
    expect(resolveMenuTarget('left', folderEntry)).toEqual({ kind: 'multi' })
    expect(resolveMenuTarget('left')).toEqual({ kind: 'multi' })
  })

  it('describes header metadata for file, folder, and multi-select targets', () => {
    expect(describeMenuTarget({ kind: 'file', entry: fileEntry })).toEqual({
      title: 'Report.txt',
      chip: 'TXT',
    })
    expect(describeMenuTarget({ kind: 'folder', entry: folderEntry })).toEqual({
      title: 'Documents',
      chip: 'DIR',
    })
    expect(describeMenuTarget({ kind: 'multi' })).toEqual({
      title: 'Multiple items',
    })
  })

  it('builds native enrichment requests for file, mixed multi-select, tree, and tab targets', () => {
    setPaneState('left', { path: 'C:\\Users\\Omega', entries: [folderEntry, fileEntry] })
    usePanesStore.setState({ volumes: [volumeInfo()] })
    selectEntries('left', [folderEntry.id, fileEntry.id])

    expect(
      buildContextMenuContent('left', { kind: 'file', entry: fileEntry }, 'windows').nativeRequest,
    ).toEqual({
      targetKind: 'file',
      targetPath: fileEntry.path,
      folderPath: 'C:\\Users\\Omega',
      selectedPaths: [fileEntry.path],
    })

    expect(buildContextMenuContent('left', { kind: 'multi' }, 'windows').nativeRequest).toEqual({
      targetKind: 'mixed',
      targetPath: null,
      folderPath: 'C:\\Users\\Omega',
      selectedPaths: [folderEntry.path, fileEntry.path],
    })

    expect(
      buildContextMenuContent('left', { kind: 'tree', path: 'C:\\' }, 'windows').nativeRequest,
    ).toEqual({
      targetKind: 'driveRoot',
      targetPath: 'C:\\',
      folderPath: 'C:\\',
      selectedPaths: ['C:\\'],
    })

    expect(
      buildContextMenuContent('left', { kind: 'tab', tabId: 'tab-1' }, 'windows').nativeRequest,
    ).toBeNull()
  })
})
