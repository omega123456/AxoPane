import { vi } from 'vitest'
import { waitFor } from '@testing-library/react'
import { ipc } from '@/tests/ipc-mock'
import {
  canDropInto,
  dropModifiers,
  isSameOrDescendant,
  performDrop,
  resolveDropKind,
  sameVolume,
  setDropEffect,
  type FileTransferDragPayload,
} from '@/lib/drag-drop'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

function payload(overrides: Partial<FileTransferDragPayload> = {}): FileTransferDragPayload {
  return {
    kind: 'file-transfer',
    sourcePaneId: 'left',
    sourceDir: TEST_ROOT,
    items: [
      {
        id: 'a',
        name: 'Alpha.txt',
        path: windowsChildPath(TEST_ROOT, 'Alpha.txt'),
        isDir: false,
        sizeBytes: 10,
      },
    ],
    ...overrides,
  }
}

describe('isSameOrDescendant', () => {
  it('treats an identical path as a match regardless of trailing separators or case', () => {
    expect(isSameOrDescendant('C:\\Root\\', 'c:\\root', 'windows')).toBe(true)
  })

  it('matches nested descendants but not sibling prefixes', () => {
    expect(isSameOrDescendant(windowsChildPath(TEST_ROOT, 'sub\\deep'), TEST_ROOT, 'windows')).toBe(
      true,
    )
    // A shared textual prefix that is not a path boundary must not match.
    expect(isSameOrDescendant('C:\\rootstuff', TEST_ROOT, 'windows')).toBe(false)
  })

  it('handles POSIX paths', () => {
    expect(isSameOrDescendant('/Users/me/docs', '/Users/me', 'macos')).toBe(true)
    expect(isSameOrDescendant('/Users/other', '/Users/me', 'macos')).toBe(false)
  })
})

describe('sameVolume', () => {
  it('compares Windows drive letters case-insensitively', () => {
    expect(sameVolume('C:\\a', 'c:\\b\\c', 'windows')).toBe(true)
    expect(sameVolume('C:\\a', 'D:\\a', 'windows')).toBe(false)
  })

  it('keys Windows UNC paths on the share root', () => {
    expect(sameVolume('\\\\server\\share\\a', '\\\\server\\share\\b', 'windows')).toBe(true)
    expect(sameVolume('\\\\server\\share\\a', '\\\\server\\other\\b', 'windows')).toBe(false)
  })

  it('treats macOS mounts under /Volumes as distinct volumes', () => {
    expect(sameVolume('/Users/me', '/Applications', 'macos')).toBe(true)
    expect(sameVolume('/Volumes/USB/a', '/Users/me', 'macos')).toBe(false)
    expect(sameVolume('/Volumes/USB/a', '/Volumes/USB/b', 'macos')).toBe(true)
  })
})

describe('resolveDropKind', () => {
  it('defaults to move within a volume and copy across volumes', () => {
    expect(
      resolveDropKind(
        { ctrlKey: false, shiftKey: false },
        { sourceDir: 'C:\\a', destinationDir: 'C:\\b' },
        'windows',
      ),
    ).toBe('move')
    expect(
      resolveDropKind(
        { ctrlKey: false, shiftKey: false },
        { sourceDir: 'C:\\a', destinationDir: 'D:\\b' },
        'windows',
      ),
    ).toBe('copy')
  })

  it('lets a force-copy modifier win over volume defaults', () => {
    expect(
      resolveDropKind(
        { ctrlKey: true, shiftKey: false },
        { sourceDir: 'C:\\a', destinationDir: 'C:\\b' },
        'windows',
      ),
    ).toBe('copy')
  })

  it('lets a force-move modifier win across volumes', () => {
    expect(
      resolveDropKind(
        { ctrlKey: false, shiftKey: true },
        { sourceDir: 'C:\\a', destinationDir: 'D:\\b' },
        'windows',
      ),
    ).toBe('move')
  })
})

describe('setDropEffect', () => {
  it('keeps a Copy-only native source accepted while preserving ordinary move drags', () => {
    const native = { effectAllowed: 'copy', dropEffect: 'none' } as DataTransfer
    const ordinary = { effectAllowed: 'copyMove', dropEffect: 'none' } as DataTransfer

    setDropEffect(native, 'move')
    setDropEffect(ordinary, 'move')

    expect(native.dropEffect).toBe('copy')
    expect(ordinary.dropEffect).toBe('move')
  })
})

describe('canDropInto', () => {
  it('rejects an empty or missing payload', () => {
    expect(canDropInto(null, 'C:\\dest', 'windows')).toBe(false)
    expect(canDropInto(payload({ items: [] }), 'C:\\dest', 'windows')).toBe(false)
  })

  it('rejects dropping onto the source folder', () => {
    expect(canDropInto(payload({ sourceDir: TEST_ROOT }), TEST_ROOT, 'windows')).toBe(false)
  })

  it('rejects dropping a folder into itself or its subtree', () => {
    const folder = payload({
      items: [
        {
          id: 'd',
          name: 'sub',
          path: windowsChildPath(TEST_ROOT, 'sub'),
          isDir: true,
          sizeBytes: null,
        },
      ],
    })
    expect(canDropInto(folder, windowsChildPath(TEST_ROOT, 'sub'), 'windows')).toBe(false)
    expect(canDropInto(folder, windowsChildPath(TEST_ROOT, 'sub\\deep'), 'windows')).toBe(false)
  })

  it('accepts a valid cross-folder drop', () => {
    expect(canDropInto(payload(), 'C:\\dest', 'windows')).toBe(true)
  })
})

describe('performDrop', () => {
  it('returns null and enqueues nothing for an invalid drop', async () => {
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)

    const result = await performDrop(
      payload({ sourceDir: TEST_ROOT }),
      { destinationDir: TEST_ROOT, modifiers: { ctrlKey: false, shiftKey: false } },
      'windows',
    )

    expect(result).toBeNull()
    expect(startOp).not.toHaveBeenCalled()
  })

  it('enqueues a move within the same volume with mapped items', async () => {
    const startOp = vi.fn(() => 'op-7')
    ipc.override('start_op', startOp)

    const result = await performDrop(
      payload(),
      { destinationDir: 'C:\\dest', modifiers: { ctrlKey: false, shiftKey: false } },
      'windows',
    )

    expect(result).toBe('op-7')
    await waitFor(() => {
      expect(startOp).toHaveBeenCalledWith({
        kind: 'move',
        destinationDir: 'C:\\dest',
        items: [
          {
            sourcePath: windowsChildPath(TEST_ROOT, 'Alpha.txt'),
            name: 'Alpha.txt',
            sizeBytes: 10,
          },
        ],
      })
    })
  })

  it('enqueues a copy when the force-copy modifier is held', async () => {
    const startOp = vi.fn(() => 'op-8')
    ipc.override('start_op', startOp)

    await performDrop(
      payload(),
      { destinationDir: 'C:\\dest', modifiers: { ctrlKey: true, shiftKey: false } },
      'windows',
    )

    await waitFor(() => {
      expect(startOp).toHaveBeenCalledWith(expect.objectContaining({ kind: 'copy' }))
    })
  })

  it('coerces a null size to zero for the queue engine', async () => {
    const startOp = vi.fn(() => 'op-9')
    ipc.override('start_op', startOp)

    await performDrop(
      payload({
        items: [
          {
            id: 'd',
            name: 'sub',
            path: windowsChildPath(TEST_ROOT, 'sub'),
            isDir: true,
            sizeBytes: null,
          },
        ],
      }),
      { destinationDir: 'C:\\dest', modifiers: { ctrlKey: false, shiftKey: false } },
      'windows',
    )

    await waitFor(() => {
      expect(startOp).toHaveBeenCalledWith(
        expect.objectContaining({ items: [expect.objectContaining({ sizeBytes: 0 })] }),
      )
    })
  })
})

describe('dropModifiers', () => {
  const keys = { altKey: true, ctrlKey: false, metaKey: true, shiftKey: false }

  it('reads Option as force-copy and Cmd as force-move on macOS', () => {
    expect(dropModifiers(keys, 'macos')).toEqual({ ctrlKey: true, shiftKey: true })
  })

  it('reads Ctrl as force-copy and Shift as force-move on Windows', () => {
    expect(dropModifiers(keys, 'windows')).toEqual({ ctrlKey: false, shiftKey: false })
    expect(dropModifiers({ ...keys, ctrlKey: true, shiftKey: true }, 'windows')).toEqual({
      ctrlKey: true,
      shiftKey: true,
    })
  })
})
