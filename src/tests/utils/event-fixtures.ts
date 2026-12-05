import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent } from 'react'
import { vi } from 'vitest'

export type MouseEventFixtureOptions = {
  button?: number
  detail?: number
  timeStamp?: number
}

export type MouseEventFixture<Target = Element> = ReactMouseEvent<Target> & {
  preventDefault: ReturnType<typeof vi.fn>
}

export function mouseEventFixture<Target = Element>(
  options: MouseEventFixtureOptions = {},
): MouseEventFixture<Target> {
  const nativeEvent = new MouseEvent('mousedown', {
    button: options.button ?? 0,
    detail: options.detail ?? 0,
  })
  const fixture = {
    button: nativeEvent.button,
    detail: nativeEvent.detail,
    timeStamp: options.timeStamp ?? nativeEvent.timeStamp,
    nativeEvent: nativeEvent,
    preventDefault: vi.fn(),
  }
  // Single boundary constructing a partial React SyntheticEvent for unit tests.
  return fixture as unknown as MouseEventFixture<Target>
}

export function dragEventFixture<Target = Element>(): ReactDragEvent<Target> {
  // Single boundary constructing a partial React DragEvent for unit tests.
  return {} as ReactDragEvent<Target>
}

export function dataTransferFixture(
  effectAllowed: DataTransfer['effectAllowed'],
  dropEffect: DataTransfer['dropEffect'] = 'none',
): DataTransfer {
  // jsdom does not implement DataTransfer; wrap the minimal drop-effect surface once.
  return { effectAllowed: effectAllowed, dropEffect: dropEffect } as DataTransfer
}
