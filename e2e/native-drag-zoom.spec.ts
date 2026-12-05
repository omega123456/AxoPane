import { expect, test } from '@playwright/test'
import { gotoScenario, requireBox, startNativeDragOntoRow } from './helpers'
import { screenshotScenarios } from '../src/tests/playwright-fixtures'

const BADGE_TRANSLATE_OFFSET_PX = { x: 16, y: 20 }
const PERCENT_DIVISOR = 100
const BADGE_POSITION_TOLERANCE_PX = 2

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

    const zoomFactor = Number(zoom) / PERCENT_DIVISOR
    const badgeBox = await requireBox(badge)
    expect(
      Math.abs(badgeBox.x - (pointer.x + BADGE_TRANSLATE_OFFSET_PX.x * zoomFactor)),
    ).toBeLessThan(BADGE_POSITION_TOLERANCE_PX)
    expect(
      Math.abs(badgeBox.y - (pointer.y + BADGE_TRANSLATE_OFFSET_PX.y * zoomFactor)),
    ).toBeLessThan(BADGE_POSITION_TOLERANCE_PX)
  })
}
