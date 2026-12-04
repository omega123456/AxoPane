import type { ReactNode } from 'react'
import { vi } from 'vitest'

type DragHandlers = Record<string, (event: unknown) => void>

export const dndKitHandlers: { current: DragHandlers } = { current: {} }

// jsdom has no pointer-event geometry, so dnd-kit's sensors cannot run; tests drive its handlers directly.
vi.mock('@dnd-kit/helpers', () => ({
  move: (_tabIds: unknown, event: { operation: { projected: unknown } }) =>
    event.operation.projected,
}))

vi.mock('@dnd-kit/react', async () => {
  const React = await import('react')
  return {
    DragDropProvider: ({ children, ...handlers }: { children: ReactNode }) => {
      dndKitHandlers.current = handlers as DragHandlers
      return React.createElement(React.Fragment, null, children)
    },
    PointerSensor: { configure: () => ({}) },
    useDroppable: () => ({ ref: () => {} }),
  }
})

vi.mock('@dnd-kit/react/sortable', () => ({
  useSortable: () => ({ handleRef: () => {}, isDragSource: false, ref: () => {} }),
}))
