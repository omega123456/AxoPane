import type { DragEvent, MouseEvent } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { entryInteractionProps } from '@/components/pane/entry-interaction'
import type { DirectoryEntry } from '@/lib/types/ipc'
import { MIDDLE_MOUSE_BUTTON, PRIMARY_MOUSE_BUTTON } from '@/lib/mouse-buttons'
import { fileRowActions } from '@/tests/utils/file-row-actions'
import { directoryEntry } from '@/tests/utils/entry-fixtures'

const DOUBLE_CLICK_DETAIL = 2
const CLICK_TIMESTAMP = 42

const FOLDER: DirectoryEntry = directoryEntry('/root/Folder', {
  id: 'folder-id',
  iconDataUrl: null,
})

function mouseEvent(button: number) {
  return {
    button: button,
    detail: DOUBLE_CLICK_DETAIL,
    timeStamp: CLICK_TIMESTAMP,
    preventDefault: vi.fn(),
  } as unknown as MouseEvent<HTMLDivElement> & { preventDefault: ReturnType<typeof vi.fn> }
}

describe('entryInteractionProps', () => {
  it('binds the entry id into every drag and pointer handler', () => {
    const actions = fileRowActions()
    const props = entryInteractionProps(FOLDER, actions)
    const dragEvent = {} as DragEvent<HTMLDivElement>
    const clickEvent = mouseEvent(PRIMARY_MOUSE_BUTTON)

    props.onDragStart(dragEvent)
    props.onDragEnter(dragEvent)
    props.onDragOver(dragEvent)
    props.onDragLeave()
    props.onDrop(dragEvent)
    props.onDoubleClick(clickEvent)
    props.onClick(clickEvent)
    props.onContextMenu(clickEvent)

    expect(actions.onDragStart).toHaveBeenCalledWith('folder-id', dragEvent)
    expect(actions.onDragEnter).toHaveBeenCalledWith('folder-id', dragEvent)
    expect(actions.onDragOver).toHaveBeenCalledWith('folder-id', dragEvent)
    expect(actions.onDragLeave).toHaveBeenCalledWith('folder-id')
    expect(actions.onDrop).toHaveBeenCalledWith('folder-id', dragEvent)
    expect(actions.onActivate).toHaveBeenCalledWith(
      'folder-id',
      DOUBLE_CLICK_DETAIL,
      CLICK_TIMESTAMP,
    )
    expect(actions.onClick).toHaveBeenCalledWith('folder-id', clickEvent)
    expect(actions.onContextMenu).toHaveBeenCalledWith('folder-id', clickEvent)
    expect(props.onDragEnd).toBe(actions.onDragEnd)
    expect(props.onMouseDown).toBe(actions.onPointerDown)
  })

  it('opens a folder on middle click and ignores other buttons', () => {
    const actions = fileRowActions()
    const props = entryInteractionProps(FOLDER, actions)
    const primaryClick = mouseEvent(PRIMARY_MOUSE_BUTTON)
    const middleClick = mouseEvent(MIDDLE_MOUSE_BUTTON)

    props.onAuxClick(primaryClick)
    expect(actions.onMiddleClick).not.toHaveBeenCalled()
    expect(primaryClick.preventDefault).not.toHaveBeenCalled()

    props.onAuxClick(middleClick)
    expect(actions.onMiddleClick).toHaveBeenCalledWith('folder-id')
    expect(middleClick.preventDefault.mock.calls).toEqual([[]])
  })
})
