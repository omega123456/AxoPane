import { expect, test, type Locator, type Page } from '@playwright/test'
import { boxCenter, centerOf, gotoScenario, pressAndDragBetweenPoints, type Point } from './helpers'
import { screenshotScenarios, type PlaywrightScenario } from '../src/tests/playwright-fixtures'

type TabGroups = {
  leftTabs: Locator
  rightTabs: Locator
}

type TabDragZoomCase = {
  zoom: string
  scenario: PlaywrightScenario
  targetOf: (groups: TabGroups) => Locator
  expectDropped: (groups: TabGroups) => Promise<void>
}

const THIRD_TAB_INDEX = 2

const TAB_DRAG_ZOOM_CASES: TabDragZoomCase[] = [
  {
    zoom: '150',
    scenario: screenshotScenarios.tabDragZoomed.light,
    targetOf: (groups) => groups.leftTabs.nth(THIRD_TAB_INDEX),
    expectDropped: async (groups) => {
      await expect(groups.leftTabs.last()).toHaveText('Omega')
    },
  },
  {
    zoom: '80',
    scenario: screenshotScenarios.tabDragZoomed.dark,
    targetOf: (groups) => groups.rightTabs.last(),
    expectDropped: async (groups) => {
      await expect(groups.leftTabs).toHaveText(['Omega', 'Media'])
      await expect
        .poll(async () => (await groups.rightTabs.allTextContents()).sort())
        .toEqual(['Omega', 'Omega', 'review'])
    },
  },
]

function tabGroups(page: Page): TabGroups {
  return {
    leftTabs: page.getByRole('group', { name: 'Left pane tabs' }).getByRole('tab'),
    rightTabs: page.getByRole('group', { name: 'Right pane tabs' }).getByRole('tab'),
  }
}

async function draggedTabDistanceFrom(page: Page, point: Point) {
  const box = await page.locator('[data-dnd-dragging]').boundingBox()
  if (!box) return Number.POSITIVE_INFINITY
  const center = boxCenter(box)
  return Math.hypot(center.x - point.x, center.y - point.y)
}

for (const dragCase of TAB_DRAG_ZOOM_CASES) {
  test(`keeps a dragged tab under the pointer at ${dragCase.zoom}% app zoom`, async ({ page }) => {
    await gotoScenario(page, dragCase.scenario)
    const groups = tabGroups(page)
    const start = await centerOf(groups.leftTabs.nth(0).locator('..'))
    const end = await centerOf(dragCase.targetOf(groups))
    await pressAndDragBetweenPoints(page, start, end)

    await expect.poll(() => draggedTabDistanceFrom(page, end)).toBeLessThan(1)

    await page.mouse.up()
    await dragCase.expectDropped(groups)
    await expect(page.locator('[data-tab-id][style*="zoom"]')).toHaveCount(0)
  })
}
