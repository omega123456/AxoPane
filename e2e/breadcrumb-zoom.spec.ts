import { expect, test } from '@playwright/test'
import { gotoScenario, NARROW_DUAL_PANE_VIEWPORT, paneRegion, requireBox } from './helpers'
import { screenshotScenarios } from '../src/tests/playwright-fixtures'

const SUBPIXEL_ROUNDING_TOLERANCE_PX = 0.5

// The pane whose crumbs have to shorten differs per zoom; at 125% the left
// pane is too narrow for anything but a clipped current folder.
for (const [zoom, scenario, collapsedPane] of [
  ['125', screenshotScenarios.breadcrumbsZoomed.light, 'Right pane'],
  ['80', screenshotScenarios.breadcrumbsZoomed.dark, 'Left pane'],
] as const) {
  test(`fits the breadcrumbs inside the address bar at ${zoom}% app zoom`, async ({ page }) => {
    await page.setViewportSize(NARROW_DUAL_PANE_VIEWPORT)
    await gotoScenario(page, scenario)
    const pane = paneRegion(page, collapsedPane)
    await expect(pane.getByTestId('breadcrumb-collapse-marker')).toBeVisible()
    const nav = pane.getByRole('navigation', { name: `${collapsedPane} path` })
    const current = nav.locator('[aria-current="location"]')
    await expect(current).toHaveText('Foxtrot')
    const navBox = await requireBox(nav)
    const currentBox = await requireBox(current)
    expect(currentBox.x + currentBox.width).toBeLessThanOrEqual(
      navBox.x + navBox.width + SUBPIXEL_ROUNDING_TOLERANCE_PX,
    )
  })
}
