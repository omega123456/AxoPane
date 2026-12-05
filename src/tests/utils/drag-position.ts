import type { DragPositionEvent } from '@/lib/types/ipc'

export type DragModifierFlags = Pick<
  DragPositionEvent,
  'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'
>

export type ViewportPoint = {
  x: number
  y: number
}

export type DragPositionOptions = Partial<DragModifierFlags> & {
  windowChromeHeight?: number
}

const NO_MODIFIERS: DragModifierFlags = {
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
}

const NO_WINDOW_CHROME = 0
const UNSCALED_PIXEL_RATIO = 1

export function dragPositionPayload(
  point: ViewportPoint,
  options: DragPositionOptions = {},
): DragPositionEvent {
  const { windowChromeHeight = NO_WINDOW_CHROME, ...modifiers } = options
  const ratio = window.devicePixelRatio || UNSCALED_PIXEL_RATIO
  return {
    cursorX: point.x * ratio,
    cursorY: (point.y + windowChromeHeight) * ratio,
    frameWidth: window.innerWidth * ratio,
    frameHeight: (window.innerHeight + windowChromeHeight) * ratio,
    ...NO_MODIFIERS,
    ...modifiers,
  }
}
