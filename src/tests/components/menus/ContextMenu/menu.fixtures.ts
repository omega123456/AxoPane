import { onTestFinished, vi } from 'vitest'
import { noopContextAction, type ContextMenuAction } from '@/lib/context-menu/context-menu-actions'
import type {
  ContextMenuActionRow,
  ContextMenuDocument,
  ContextMenuNativeRequest,
  ContextMenuRowItem,
  ContextMenuSection,
  ContextMenuStripItem,
  ContextMenuSubmenuRow,
  ContextMenuSubmenuRowItem,
} from '@/lib/types/context-menu'
import type { LoadNativeMenuResponse } from '@/lib/types/ipc'
import { useClipboardStore } from '@/stores/clipboard-store'
import { useContextMenuStore } from '@/stores/context-menu-store'
import { useInlineRenameStore } from '@/stores/inline-rename-store'
import { fileEntry as fileEntryAt } from '@/tests/utils/entry-fixtures'
import { OMEGA_HOME, windowsChildPath } from '@/tests/utils/fixture-constants'
import { nativeMenuItem } from '@/tests/utils/native-menu-fixtures'
import { resetAppStores, setPaneState } from '@/tests/utils/stores'

type StripIconName = 'copy' | 'cut'

export const NATIVE_SECTION_ID = 'native-extras'
export const EMPTY_RECT = DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 })

const STRIP_LABELS: Record<StripIconName, string> = { copy: 'Copy', cut: 'Cut' }

export const fileEntry = fileEntryAt(windowsChildPath(OMEGA_HOME, 'Report.txt'), {
  id: 'report',
  sizeBytes: 64,
  typeLabel: 'TXT file',
})

export const FIXTURE_NATIVE_ITEMS = [
  nativeMenuItem({
    id: 'fixture-open-with',
    label: 'Open with Fixture',
    canonicalActionKind: 'openWith',
    normalizedVerb: 'OpenWith',
    invokeToken: 'native:fixture-native-request:1',
  }),
  nativeMenuItem({
    id: 'fixture-archive-tools',
    label: 'Fixture archive tools',
    children: [
      nativeMenuItem({
        id: 'fixture-compress',
        label: 'Add to fixture.zip',
        canonicalActionKind: 'compress',
        normalizedVerb: 'compress',
        invokeToken: 'native:fixture-native-request:2',
      }),
      nativeMenuItem({
        id: 'fixture-share-with-team',
        label: 'Share with team',
        normalizedVerb: 'sharewithteam',
        invokeToken: 'native:fixture-native-request:4',
      }),
    ],
  }),
  nativeMenuItem({
    id: 'fixture-open-terminal',
    label: 'Open in Fixture Terminal',
    normalizedVerb: 'openinfixtureterminal',
    invokeToken: 'native:fixture-native-request:5',
  }),
]

export function resetContextMenuTestStores() {
  resetAppStores()
  useContextMenuStore.getState().closeMenu()
  useClipboardStore.getState().clearClipboard()
  useInlineRenameStore.getState().reset()
  setPaneState('left', { path: OMEGA_HOME, entries: [fileEntry], focusedEntryId: fileEntry.id })
}

export function openMenu(menu: Partial<ContextMenuDocument> = {}) {
  useContextMenuStore.getState().openMenu({
    paneId: 'left',
    x: 24,
    y: 48,
    title: 'Report.txt',
    topStrip: [],
    sections: [],
    nativeRequest: null,
    nativeSectionId: null,
    ...menu,
  })
}

export function actionRow(
  id: string,
  label: string,
  extra: Partial<ContextMenuActionRow> = {},
): ContextMenuActionRow {
  return {
    id: id,
    kind: 'action',
    label: label,
    owner: 'app',
    action: noopContextAction(id),
    ...extra,
  }
}

export function section(id: string, rows: ContextMenuRowItem[]): ContextMenuSection {
  return { id: id, rows: rows }
}

export function submenuItem(
  id: string,
  label: string,
  extra: Partial<ContextMenuSubmenuRow> = {},
): ContextMenuSubmenuRow {
  return { id: id, label: label, owner: 'app', action: noopContextAction(id), ...extra }
}

export function toolsSubmenu(rows: ContextMenuSubmenuRow[]): ContextMenuSubmenuRowItem {
  return {
    id: 'tools',
    kind: 'submenu',
    label: 'Tools',
    owner: 'app',
    children: { id: 'tools-panel', rows: rows },
  }
}

export function stripItem(
  iconName: StripIconName,
  action: ContextMenuAction,
): ContextMenuStripItem {
  return {
    id: `strip-${iconName}`,
    label: STRIP_LABELS[iconName],
    owner: 'app',
    icon: { kind: 'app', name: iconName },
    action: action,
  }
}

export function fileNativeRequest(path: string): ContextMenuNativeRequest {
  return {
    targetKind: 'file',
    targetPath: path,
    folderPath: OMEGA_HOME,
    selectedPaths: [path],
  }
}

export function openNativeMenuFor(title: string, path: string) {
  openMenu({
    title: title,
    sections: [section('footer', [])],
    nativeRequest: fileNativeRequest(path),
    nativeSectionId: NATIVE_SECTION_ID,
  })
}

export function nativeResponse(requestId: string, label: string): LoadNativeMenuResponse {
  return {
    requestId: requestId,
    items: [
      nativeMenuItem({
        id: `${requestId}-terminal`,
        label: label,
        invokeToken: `native:${requestId}:1`,
      }),
    ],
  }
}

export function isToolsMenuItem(element: HTMLElement) {
  const isMenuItem = element.getAttribute('role') === 'menuitem'
  return isMenuItem && Boolean(element.textContent?.includes('Tools'))
}

export function isMenuLabelled(element: HTMLElement, label: string) {
  const isMenu = element.getAttribute('role') === 'menu'
  return isMenu && element.getAttribute('aria-label') === label
}

export function stubElementRects(rectFor: (element: HTMLElement) => DOMRect) {
  const rectSpy = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function measured(this: HTMLElement) {
      return rectFor(this)
    })
  onTestFinished(() => rectSpy.mockRestore())
}
