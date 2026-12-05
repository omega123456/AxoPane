import { expect, test } from '@playwright/test'
import { gotoScenario, requireBox, type Point } from './helpers'
import { screenshotScenarios } from '../src/tests/playwright-fixtures'

type Box = Awaited<ReturnType<typeof requireBox>>
type Corner = 'top-left' | 'bottom-left' | 'right-edge'

const TAB_EDGE_INSET_PX = 2
const HALF_DIVISOR = 2
const THIRD_TAB_INDEX = 2
const FOURTH_TAB_INDEX = 3
const EXPECTED_MULTI_TAB_LABELS = ['Omega', 'C:', 'E:', 'Z:']

const CORNER_POINTS: Record<Corner, (box: Box) => Point> = {
  'top-left': (box) => ({ x: box.x + TAB_EDGE_INSET_PX, y: box.y + TAB_EDGE_INSET_PX }),
  'bottom-left': (box) => ({
    x: box.x + TAB_EDGE_INSET_PX,
    y: box.y + box.height - TAB_EDGE_INSET_PX,
  }),
  'right-edge': (box) => ({
    x: box.x + box.width - TAB_EDGE_INSET_PX,
    y: box.y + box.height / HALF_DIVISOR,
  }),
}

test('switches tabs from anywhere on the tab, not just its label', async ({ page }) => {
  await gotoScenario(page, screenshotScenarios.tabs.light)
  const tabs = page.getByRole('group', { name: 'Left pane tabs' }).getByRole('tab')
  await expect(tabs).toHaveText(EXPECTED_MULTI_TAB_LABELS)

  // Each point is inside the tab's outline but outside the label's own box:
  // the top-left corner, the bottom-left corner and the right-hand padding.
  for (const [index, corner] of [
    [1, 'top-left'],
    [THIRD_TAB_INDEX, 'bottom-left'],
    [FOURTH_TAB_INDEX, 'right-edge'],
  ] as const) {
    const box = await requireBox(tabs.nth(index).locator('..'))
    const point = CORNER_POINTS[corner](box)
    await page.mouse.click(point.x, point.y)
    await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true')
  }
})
