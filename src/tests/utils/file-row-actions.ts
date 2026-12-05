import { vi } from 'vitest'
import type { FileRowActions } from '@/components/pane/FileRow'

export function fileRowActions(overrides: Partial<FileRowActions> = {}): FileRowActions {
  return {
    onPointerDown: vi.fn(),
    onActivate: vi.fn(),
    onClick: vi.fn(),
    onContextMenu: vi.fn(),
    onMiddleClick: vi.fn(),
    onDragStart: vi.fn(),
    onDragEnd: vi.fn(),
    onDragEnter: vi.fn(),
    onDragOver: vi.fn(),
    onDragLeave: vi.fn(),
    onDrop: vi.fn(),
    onRenameChange: vi.fn(),
    onRenameSubmit: vi.fn(),
    onRenameCancel: vi.fn(),
    onRenameBlur: vi.fn(),
    ...overrides,
  }
}
