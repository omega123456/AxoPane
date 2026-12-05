import { render } from '@testing-library/react'
import { DualPaneIcon, SinglePaneIcon } from '@/components/icons/custom-icons'

describe('custom icons', () => {
  it('renders the single-pane glyph', () => {
    const { container } = render(<SinglePaneIcon className="h-4 w-4" />)
    expect(container.querySelector('svg')).toBeInTheDocument()
    expect(
      Array.from(container.querySelectorAll('rect')).map((rect) => rect.getAttribute('x')),
    ).toEqual(['2'])
  })

  it('renders the dual-pane glyph with two rects', () => {
    const { container } = render(<DualPaneIcon className="h-4 w-4" />)
    expect(
      Array.from(container.querySelectorAll('rect')).map((rect) => rect.getAttribute('x')),
    ).toEqual(['2', '8.8'])
  })
})
