import { vi } from 'vitest'

const CSS_PIXEL_UNIT = 'px'

// jsdom has no layout, so useElementWidth reads an empty computed width.
export function mockComputedWidth(
  width: number,
  matches: (element: Element) => boolean = () => true,
) {
  if (vi.isMockFunction(window.getComputedStyle)) {
    window.getComputedStyle.mockRestore()
  }
  const originalGetComputedStyle = window.getComputedStyle
  return vi
    .spyOn(window, 'getComputedStyle')
    .mockImplementation((element: Element, pseudoElement?: string | null) => {
      const style = originalGetComputedStyle(element, pseudoElement)
      if (matches(element)) {
        Object.defineProperty(style, 'width', {
          configurable: true,
          value: `${width}${CSS_PIXEL_UNIT}`,
        })
      }
      return style
    })
}
