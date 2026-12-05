import { vi } from 'vitest'
import { mockComputedWidth } from '@/tests/element-width'

export type Restore = () => void

const DOCUMENT_ZOOM_PROPERTY = 'zoom'

function restoreOwnProperty(
  target: object,
  key: PropertyKey,
  ownDescriptor: PropertyDescriptor | undefined,
) {
  if (ownDescriptor) {
    Object.defineProperty(target, key, ownDescriptor)
    return
  }
  Reflect.deleteProperty(target, key)
}

export function overrideProperty(target: object, key: PropertyKey, value: unknown): Restore {
  const ownDescriptor = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, writable: true, value: value })
  return () => restoreOwnProperty(target, key, ownDescriptor)
}

export function stubNavigatorPlatform(platform: string): Restore {
  const platformSpy = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  return () => platformSpy.mockRestore()
}

export function stubClipboard(clipboard: Partial<Clipboard>): Restore {
  return overrideProperty(navigator, 'clipboard', clipboard)
}

export function setViewport(width: number, height: number): Restore {
  const restoreWidth = overrideProperty(window, 'innerWidth', width)
  const restoreHeight = overrideProperty(window, 'innerHeight', height)
  return () => {
    restoreHeight()
    restoreWidth()
  }
}

export function mockGridViewport(width: number, height: number): Restore {
  const boundingRect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue(DOMRect.fromRect({ width, height }))
  const computedWidth = mockComputedWidth(width)
  return () => {
    computedWidth.mockRestore()
    boundingRect.mockRestore()
  }
}

export function withDocumentZoom(zoom: string): Restore {
  document.documentElement.style.setProperty(DOCUMENT_ZOOM_PROPERTY, zoom)
  return () => document.documentElement.style.removeProperty(DOCUMENT_ZOOM_PROPERTY)
}

export type PlatformStub = {
  set: (platform: string) => void
  restore: Restore
}

export function createPlatformStub(): PlatformStub {
  let restoreCurrent: Restore = () => {}
  return {
    set: (platform) => {
      restoreCurrent()
      restoreCurrent = stubNavigatorPlatform(platform)
    },
    restore: () => {
      restoreCurrent()
      restoreCurrent = () => {}
    },
  }
}
