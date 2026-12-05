import { expect, test } from '@playwright/test'
import { gotoScenario, requireBox, startNativeDragOntoRow } from './helpers'
import { screenshotScenarios } from '../src/tests/playwright-fixtures'

/** Matches the badge's `translate-x-4` / `translate-y-5`, which the zoom scales too. */
const BADGE_OFFSET = { x: 16, y: 20 }

for (const [zoom, scenario] of [
  ['150', screenshotScenarios.nativeDragZoomed.light],
  ['80', screenshotScenarios.nativeDragZoomed.dark],
] as const) {
  test(`keeps the drag badge on the pointer at ${zoom}% app zoom`, async ({ page }) => {
    await gotoScenario(page, scenario)

    const pointer = await startNativeDragOntoRow(page, {
      source: /Report\.txt/,
      target: /Documents/,
    })

    const badge = page.getByText('Move', { exact: true })
    await expect(badge).toBeVisible()

    // The badge sits at the pointer plus its own offset, which scales with zoom.
    // Without cancelling the zoom the badge lands at pointer × factor — hundreds
    // of pixels away at 150%.
    const factor = Number(zoom) / 100
    const badgeBox = await requireBox(badge)
    expect(Math.abs(badgeBox.x - (pointer.x + BADGE_OFFSET.x * factor))).toBeLessThan(2)
    expect(Math.abs(badgeBox.y - (pointer.y + BADGE_OFFSET.y * factor))).toBeLessThan(2)
  })
}
