import { beforeEach, describe, expect, it } from 'vitest'
import { buildAppContextMenuContent } from '@/lib/context-menu/app-menu-model'
import type { PlatformOs } from '@/lib/keymap'
import { TRASH_PATH } from '@/lib/trash'
import type {
  ContextMenuContent,
  ContextMenuRowItem,
  ContextMenuTarget,
} from '@/lib/types/context-menu'
import { useClipboardStore } from '@/stores/clipboard-store'
import { useKeymapStore } from '@/stores/keymap-store'
import { defaultLayout, useLayoutStore } from '@/stores/layout-store'
import { usePanesStore } from '@/stores/panes-store'
import { useTabsStore } from '@/stores/tabs-store'
import { useConfigStore } from '@/stores/config-store'
import {
  EVERYTHING_INDEX_READY,
  EVERYTHING_INDEX_UNAVAILABLE,
  macIndexStatus,
} from '@/tests/utils/index-status-fixtures'
import { directoryEntry, fileEntry as fileEntryAt } from '@/tests/utils/entry-fixtures'
import { OMEGA_HOME, windowsChildPath } from '@/tests/utils/fixture-constants'
import { resetAppStores, setPaneState, selectEntries } from '@/tests/utils/stores'
import { tabInput } from '@/tests/utils/tab-fixtures'
import { volumeInfo } from '@/tests/utils/volume-fixtures'

const ACTIVE_TAB_PATH = '.'
const PRIMARY_SECTION = 0
const SECONDARY_SECTION = 1
const FOOTER_SECTION = 2
const NETWORK_SHARE_PATH = '\\\\server\\Share'

const folderEntry = directoryEntry(windowsChildPath(OMEGA_HOME, 'Documents'), {
  id: 'docs',
  itemCount: 3,
})

const fileEntry = fileEntryAt(windowsChildPath(OMEGA_HOME, 'Report.txt'), {
  id: 'report',
  sizeBytes: null,
  itemCount: 3,
  typeLabel: 'TXT file',
})

const zipEntry = fileEntryAt(windowsChildPath(OMEGA_HOME, 'Archive.zip'), {
  id: 'archive',
  sizeBytes: null,
  itemCount: 3,
  typeLabel: 'ZIP archive',
})

const MENU_VOLUMES = [
  volumeInfo({ label: 'System' }),
  volumeInfo({ mountRoot: '\\\\server\\', label: 'Share', isNetwork: true }),
  volumeInfo({ mountRoot: 'E:\\', label: 'USB Stick', isRemovable: true }),
]

function menuFor(target: ContextMenuTarget, platform: PlatformOs = 'windows') {
  return buildAppContextMenuContent('left', target, platform)
}

function treeMenu(path: string, platform: PlatformOs = 'windows') {
  return menuFor({ kind: 'tree', path: path }, platform)
}

function rowsOf(content: ContextMenuContent): ContextMenuRowItem[] {
  return content.sections.flatMap((section) => section.rows)
}

function rowNamed(content: ContextMenuContent, label: string) {
  return rowsOf(content).find((row) => row.label === label)
}

function sectionRows(content: ContextMenuContent, sectionIndex: number) {
  return content.sections[sectionIndex]?.rows ?? []
}

function sectionLabels(content: ContextMenuContent, sectionIndex: number) {
  return sectionRows(content, sectionIndex).map((row) => row.label)
}

function sectionRowNamed(content: ContextMenuContent, sectionIndex: number, label: string) {
  return sectionRows(content, sectionIndex).find((row) => row.label === label)
}

function sectionIds(content: ContextMenuContent) {
  return content.sections.map((section) => section.id)
}

describe('buildAppContextMenuContent', () => {
  beforeEach(() => {
    useClipboardStore.getState().clearClipboard()
    resetAppStores()
    useKeymapStore.getState().reset()
    useLayoutStore.setState({ defaultPaneMode: defaultLayout.defaultPaneMode })
    usePanesStore.setState({
      folderSizeIndexStatus: EVERYTHING_INDEX_UNAVAILABLE,
      volumes: MENU_VOLUMES,
    })
    setPaneState('left', {
      path: OMEGA_HOME,
      entries: [folderEntry, fileEntry],
      focusedEntryId: folderEntry.id,
    })
  })

  it('builds folder content with the quick strip and Open first in the primary group', () => {
    const content = menuFor({ kind: 'folder', entry: folderEntry })

    expect(content.topStrip.map((item) => item.label)).toEqual(['Cut', 'Copy', 'Rename', 'Delete'])
    expect(sectionIds(content)).toEqual(['primary', 'secondary', 'footer'])
    expect(sectionLabels(content, PRIMARY_SECTION)).toEqual([
      'Open',
      'Open in new tab',
      'Open in other pane',
      'Open with',
    ])
    expect(sectionLabels(content, SECONDARY_SECTION)).toContain('Copy as path')
    expect(sectionLabels(content, SECONDARY_SECTION)).toContain('Add to Favourites')
    const appRows = rowsOf(content).filter((row) => row.owner === 'app')
    expect(appRows.every((row) => row.icon?.kind === 'app')).toBe(true)
    expect(sectionRows(content, PRIMARY_SECTION)[0]?.strong).toBe(true)
    expect(sectionRowNamed(content, SECONDARY_SECTION, 'Calculate size')?.disabled).toBe(false)
    expect(sectionRowNamed(content, SECONDARY_SECTION, 'Delete permanently')).toMatchObject({
      danger: true,
    })
    expect(sectionLabels(content, FOOTER_SECTION)).toEqual(['Properties'])
  })

  it('keeps Paste enabled when the cached clipboard is empty', () => {
    const menus = [
      menuFor({ kind: 'folder', entry: folderEntry }),
      menuFor({ kind: 'multi' }),
      menuFor({ kind: 'empty' }),
    ]

    for (const menu of menus) {
      expect(rowNamed(menu, 'Paste')?.disabled).toBeFalsy()
      expect(rowNamed(menu, 'Paste')).toBeDefined()
    }
  })

  it('disables duplicate favourite actions and offers removal for favourite shortcuts', () => {
    useConfigStore.setState({ favourites: [folderEntry.path] })
    const folderContent = menuFor({ kind: 'folder', entry: folderEntry })
    expect(rowNamed(folderContent, 'Add to Favourites')).toMatchObject({ disabled: true })

    const favouriteContent = menuFor({ kind: 'favourite', path: folderEntry.path })
    expect(rowNamed(favouriteContent, 'Remove from Favourites')).toMatchObject({
      action: { kind: 'remove-favourite', path: folderEntry.path },
    })
    expect(rowNamed(favouriteContent, 'Rename Favourite')).toMatchObject({
      action: { kind: 'rename-favourite', path: folderEntry.path },
    })

    expect(rowNamed(treeMenu(folderEntry.path), 'Rename Favourite')).toBeUndefined()
  })

  it('uses the targeted tab path and exposes lock state in tab menus', () => {
    const first = useTabsStore.getState().panes.left.tabs[0]
    useTabsStore.getState().setTabLocked('left', first.id, true)
    useTabsStore.getState().addTab('left', tabInput('C:\\active'))
    const content = menuFor({ kind: 'tab', tabId: first.id })
    expect(rowNamed(content, 'Open in other pane')).toMatchObject({
      action: { kind: 'navigate', path: ACTIVE_TAB_PATH, destination: 'other-pane' },
    })
    expect(rowNamed(content, 'Add to Favourites')).toMatchObject({
      action: { kind: 'add-favourite', path: ACTIVE_TAB_PATH },
    })
    expect(rowNamed(content, 'Unlock tab')).toBeDefined()
    expect(rowNamed(content, 'Clone tab')).toMatchObject({
      action: { kind: 'clone-tab', tabId: first.id },
    })
  })

  it('enforces close boundaries and favourite removal in tab menus', () => {
    const first = useTabsStore.getState().panes.left.tabs[0]
    useTabsStore.getState().setTabLocked('left', first.id, true)
    useTabsStore.getState().addTab('left', tabInput('C:\\active'))
    const firstContent = menuFor({ kind: 'tab', tabId: first.id })
    expect(rowNamed(firstContent, 'Close tab')).toMatchObject({ disabled: true })
    expect(rowNamed(firstContent, 'Close tabs to the left')).toMatchObject({ disabled: true })
    expect(rowNamed(firstContent, 'Close tabs to the right')).toMatchObject({
      disabled: false,
      action: { kind: 'close-tabs-beside', tabId: first.id, side: 'right' },
    })
    const last = useTabsStore.getState().panes.left.tabs[1].id
    const lastContent = menuFor({ kind: 'tab', tabId: last })
    expect(rowNamed(lastContent, 'Close tabs to the left')).toMatchObject({ disabled: true })
    expect(rowNamed(lastContent, 'Close tabs to the right')).toMatchObject({ disabled: true })

    useConfigStore.setState({ favourites: [ACTIVE_TAB_PATH] })
    const favouriteContent = menuFor({ kind: 'tab', tabId: first.id })
    expect(rowNamed(favouriteContent, 'Remove from Favourites')).toMatchObject({
      action: { kind: 'remove-favourite', path: ACTIVE_TAB_PATH },
    })
  })

  it('exposes canonical tab movement actions with boundary and single-pane rules', () => {
    const first = useTabsStore.getState().panes.left.tabs[0].id
    const second = useTabsStore.getState().addTab('left', tabInput('C:\\next'))
    const content = menuFor({ kind: 'tab', tabId: first })
    const rows = rowsOf(content)

    expect(rowNamed(content, 'Move tab left')).toMatchObject({
      disabled: true,
      icon: { kind: 'app', name: 'arrow-left' },
    })
    expect(rowNamed(content, 'Move tab right')).toMatchObject({
      action: { kind: 'move-tab', tabId: first, destinationPaneId: 'left', destinationIndex: 1 },
      icon: { kind: 'app', name: 'arrow-right' },
    })
    expect(rowNamed(content, 'Move tab to right pane')).toMatchObject({
      action: { kind: 'move-tab', tabId: first, destinationPaneId: 'right', destinationIndex: 1 },
      icon: { kind: 'app', name: 'panel-right' },
    })
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length)

    useLayoutStore.getState().setDefaultPaneMode('single')
    const singleContent = menuFor({ kind: 'tab', tabId: second })
    expect(rowNamed(singleContent, 'Move tab to right pane')).toMatchObject({ hidden: true })
  })

  it('keeps unsupported file actions disabled and hides folder-size rows when Everything is available', () => {
    usePanesStore.setState({ folderSizeIndexStatus: EVERYTHING_INDEX_READY })
    const folderCalculateRow = () =>
      sectionRowNamed(
        menuFor({ kind: 'folder', entry: folderEntry }),
        SECONDARY_SECTION,
        'Calculate size',
      )

    expect(folderCalculateRow()?.hidden).toBe(false)
    usePanesStore
      .getState()
      .applySizeStates([
        { path: folderEntry.path, state: 'ready', source: 'everything', sizeBytes: 1 },
      ])

    const fileContent = menuFor({ kind: 'file', entry: fileEntry }, 'macos')
    const zipContent = menuFor({ kind: 'file', entry: zipEntry })

    expect(folderCalculateRow()?.hidden).toBe(true)
    expect(sectionRowNamed(fileContent, SECONDARY_SECTION, 'Extract')?.disabled).toBe(true)
    expect(sectionRowNamed(zipContent, SECONDARY_SECTION, 'Extract')?.disabled).toBe(false)
    expect(sectionRowNamed(fileContent, PRIMARY_SECTION, 'Open in new tab')?.disabled).toBe(true)
    expect(sectionRowNamed(fileContent, PRIMARY_SECTION, 'Open in new tab')?.shortcut).toBe(
      '⌘Enter',
    )
    expect(sectionRowNamed(fileContent, PRIMARY_SECTION, 'Open in other pane')?.shortcut).toBe(
      '⌘⇧Enter',
    )
  })

  it('shows "Calculate size" when automatic sizing is off or the folder size is unknown', () => {
    usePanesStore.setState({ folderSizeIndexStatus: macIndexStatus() })
    const calculateRow = () =>
      sectionRowNamed(
        menuFor({ kind: 'folder', entry: folderEntry }, 'macos'),
        SECONDARY_SECTION,
        'Calculate size',
      )
    const treeRow = () => rowNamed(treeMenu(folderEntry.path, 'macos'), 'Calculate size')

    expect(calculateRow()?.hidden).toBe(false)
    expect(treeRow()?.hidden).toBe(false)

    usePanesStore
      .getState()
      .applySizeStates([{ path: folderEntry.path, state: 'ready', source: 'index', sizeBytes: 1 }])
    expect(calculateRow()?.hidden).toBe(true)
    expect(treeRow()?.hidden).toBe(true)

    usePanesStore
      .getState()
      .applySizeStates([
        { path: folderEntry.path, state: 'unknown', source: 'index', sizeBytes: null },
      ])
    expect(calculateRow()?.hidden).toBe(false)
    expect(treeRow()?.hidden).toBe(false)

    usePanesStore
      .getState()
      .applySizeStates([{ path: folderEntry.path, state: 'ready', source: 'index', sizeBytes: 1 }])
    expect(calculateRow()?.hidden).toBe(true)
    useConfigStore.setState({ autoFolderSize: false })
    expect(calculateRow()?.hidden).toBe(false)
  })

  it('uses a reduced strip for multi-select menus', () => {
    selectEntries('left', [folderEntry.id, fileEntry.id])

    const multiContent = menuFor({ kind: 'multi' })

    expect(multiContent.topStrip.map((item) => item.label)).toEqual(['Cut', 'Copy', 'Delete'])
    expect(sectionLabels(multiContent, PRIMARY_SECTION)).toContain('Copy as path')
    expect(sectionRowNamed(multiContent, PRIMARY_SECTION, 'Delete permanently')).toMatchObject({
      danger: true,
      disabled: false,
    })
    expect(sectionLabels(multiContent, SECONDARY_SECTION)).toEqual(['Properties'])
  })

  it('keeps tree menus app-owned with disabled network size calculation', () => {
    const treeContent = treeMenu(NETWORK_SHARE_PATH)

    expect(treeContent.topStrip).toEqual([])
    expect(sectionRows(treeContent, PRIMARY_SECTION)[0]?.label).toBe('Open')
    expect(sectionLabels(treeContent, SECONDARY_SECTION)).toContain('Copy as path')
    expect(sectionRowNamed(treeContent, SECONDARY_SECTION, 'Calculate size')?.disabled).toBe(true)
    expect(sectionLabels(treeContent, FOOTER_SECTION)).toEqual(['Properties'])
  })

  it('offers explicit right/left pane open rows for tree nodes in dual-pane mode', () => {
    expect(sectionLabels(treeMenu('C:\\'), PRIMARY_SECTION)).toEqual([
      'Open',
      'Open in right pane',
      'Open in left pane',
    ])
  })

  it('falls back to a single "Open in new tab" row for tree nodes in single-pane mode', () => {
    useLayoutStore.getState().setDefaultPaneMode('single')

    expect(sectionLabels(treeMenu('C:\\'), PRIMARY_SECTION)).toEqual(['Open', 'Open in new tab'])
  })

  it('offers Eject only for removable volume roots in the tree menu on macOS', () => {
    const removableRootContent = treeMenu('E:\\', 'macos')

    expect(sectionIds(removableRootContent)).toContain('eject')
    const ejectRow = removableRootContent.sections
      .find((section) => section.id === 'eject')
      ?.rows.find((row) => row.label === 'Eject')
    expect(ejectRow).toMatchObject({
      icon: { kind: 'app', name: 'eject' },
      action: { kind: 'eject-volume', mountRoot: 'E:\\' },
    })

    expect(sectionIds(treeMenu('C:\\', 'macos'))).not.toContain('eject')
    expect(sectionIds(treeMenu(NETWORK_SHARE_PATH, 'macos'))).not.toContain('eject')
    expect(sectionIds(treeMenu('E:\\Photos', 'macos'))).not.toContain('eject')
  })

  it('never offers Eject on Windows (native shell Eject is used instead)', () => {
    expect(sectionIds(treeMenu('E:\\'))).not.toContain('eject')
  })

  it('only enables Extract for all-ZIP multi-selections', () => {
    const otherZip = {
      ...zipEntry,
      id: 'archive-2',
      path: windowsChildPath(OMEGA_HOME, 'Other.ZIP'),
      name: 'Other.ZIP',
    }
    setPaneState('left', { entries: [zipEntry, otherZip, fileEntry] })

    selectEntries('left', [zipEntry.id, otherZip.id])
    const zipOnlyContent = menuFor({ kind: 'multi' })

    selectEntries('left', [zipEntry.id, fileEntry.id])
    const mixedContent = menuFor({ kind: 'multi' })

    expect(sectionRowNamed(zipOnlyContent, PRIMARY_SECTION, 'Extract')?.disabled).toBe(false)
    expect(sectionRowNamed(mixedContent, PRIMARY_SECTION, 'Extract')?.disabled).toBe(true)
  })

  it('adds a properties footer to empty background menus', () => {
    const content = menuFor({ kind: 'empty' })

    expect(content.sections.at(-1)?.rows.map((row) => row.label)).toEqual(['Properties'])
  })

  describe('trash pane', () => {
    const trashEntryWithOriginal = {
      ...fileEntry,
      id: 'report.txt',
      trashId: 'report.txt',
      originalPath: windowsChildPath(OMEGA_HOME, 'Report.txt'),
    }
    const trashEntryOrphaned = {
      ...fileEntry,
      id: 'orphan.txt',
      name: 'orphan.txt',
      trashId: 'orphan.txt',
      originalPath: undefined,
    }

    beforeEach(() => {
      setPaneState('left', {
        path: TRASH_PATH,
        entries: [trashEntryWithOriginal, trashEntryOrphaned],
      })
    })

    it('offers restore and delete-permanently for a single trash entry, disabling restore without an original path', () => {
      const restorable = menuFor({ kind: 'file', entry: trashEntryWithOriginal })
      expect(sectionLabels(restorable, PRIMARY_SECTION)).toEqual(['Restore', 'Delete permanently'])
      expect(sectionRows(restorable, PRIMARY_SECTION)[0]).toMatchObject({ disabled: false })
      expect(sectionRows(restorable, PRIMARY_SECTION)[1]).toMatchObject({ danger: true })

      const orphaned = menuFor({ kind: 'file', entry: trashEntryOrphaned })
      expect(sectionRows(orphaned, PRIMARY_SECTION)[0]).toMatchObject({ disabled: true })
    })

    it('disables multi-select restore when any selected entry lacks an original path', () => {
      selectEntries('left', [trashEntryWithOriginal.id, trashEntryOrphaned.id])

      const content = menuFor({ kind: 'multi' })
      expect(sectionLabels(content, PRIMARY_SECTION)).toEqual(['Restore', 'Delete permanently'])
      expect(sectionRows(content, PRIMARY_SECTION)[0]).toMatchObject({ disabled: true })
    })

    it('offers a single Empty trash action for the trash tree row and the pane background', () => {
      expect(sectionLabels(treeMenu(TRASH_PATH), PRIMARY_SECTION)).toEqual(['Empty Trash'])
      expect(sectionLabels(menuFor({ kind: 'empty' }), PRIMARY_SECTION)).toEqual(['Empty Trash'])
    })

    it('offers a Properties row for the trash tree node, targeting the native Recycle Bin on Windows', () => {
      const propertiesRow = rowNamed(treeMenu(TRASH_PATH), 'Properties')
      expect(propertiesRow).toBeDefined()
      expect(propertiesRow).toMatchObject({
        action: {
          kind: 'properties',
          items: [expect.objectContaining({ path: 'shell:RecycleBinFolder', name: 'Recycle Bin' })],
        },
      })

      expect(rowNamed(treeMenu(TRASH_PATH, 'macos'), 'Properties')).toMatchObject({
        action: {
          kind: 'properties',
          items: [expect.objectContaining({ path: TRASH_PATH, name: 'Recycle Bin' })],
        },
      })
    })
  })
})
