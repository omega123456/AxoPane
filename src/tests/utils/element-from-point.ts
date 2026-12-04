import { vi } from 'vitest'

type HitTest = (x: number, y: number) => Element | null

export function mockElementFromPoint(hitTest: HitTest) {
  const elementFromPoint = vi.fn(hitTest)
  Object.defineProperty(document, 'elementFromPoint', {
    configurable: true,
    writable: true,
    value: elementFromPoint,
  })
  return elementFromPoint
}

export function restoreElementFromPoint() {
  Reflect.deleteProperty(document, 'elementFromPoint')
}
