import { useContextMenuStore } from '@/stores/context-menu-store'

export function openContextMenuRowLabels() {
  const sections = useContextMenuStore.getState().menu?.sections ?? []
  return sections.flatMap((section) => section.rows).map((row) => row.label)
}
