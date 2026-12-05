import { expect, test } from '@playwright/test'
import { gotoScenario, requireBox, type Point } from './helpers'

type Box = Awaited<ReturnType<typeof requireBox>>
type Corner = 'top-left' | 'bottom-left' | 'right-edge'

const TAB_EDGE_INSET_PX = 2

const CORNER_POINTS: Record<Corner, (box: Box) => Point> = {
  'top-left': (box) => ({ x: box.x + TAB_EDGE_INSET_PX, y: box.y + TAB_EDGE_INSET_PX }),
  'bottom-left': (box) => ({
    x: box.x + TAB_EDGE_INSET_PX,
    y: box.y + box.height - TAB_EDGE_INSET_PX,
  }),
  'right-edge': (box) => ({ x: box.x + box.width - TAB_EDGE_INSET_PX, y: box.y + box.height / 2 }),
}
import { screenshotScenarios } from '../src/tests/playwright-fixtures'

test('switches tabs from anywhere on the tab, not just its label', async ({ page }) => {
  await gotoScenario(page, screenshotScenarios.tabs.light)
  const tabs = page.getByRole('group', { name: 'Left pane tabs' }).getByRole('tab')
  await expect(tabs).toHaveCount(4)

  // Each point is inside the tab's outline but outside the label's own box:
  // the top-left corner, the bottom-left corner and the right-hand padding.
  for (const [index, corner] of [
    [1, 'top-left'],
    [2, 'bottom-left'],
    [3, 'right-edge'],
  ] as const) {
    const box = await requireBox(tabs.nth(index).locator('..'))
    const point = CORNER_POINTS[corner](box)
    await page.mouse.click(point.x, point.y)
    await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true')
  }
})
