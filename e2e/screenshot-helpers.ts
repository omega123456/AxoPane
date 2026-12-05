import { expect, type Locator, type Page } from '@playwright/test'
import { formatCount } from '../src/lib/format'
import { playwrightFixtures } from '../src/tests/playwright-fixtures'
import { boxCenter, cutShortcut, leftPaneRegion, openNewFolderDialog, requireBox } from './helpers'

const MARQUEE_START_OFFSET_X = 20
const MARQUEE_START_OFFSET_Y = 150
const MARQUEE_END_OFFSET_X = 240
const MARQUEE_END_OFFSET_Y = 10
const MARQUEE_DRAG_STEPS = 10
const STICKY_TREE_SCROLL_TOP_PX = 420
const SUBMENU_VIEWPORT_MARGIN_PX = 8
const SUBMENU_VERTICAL_ALIGNMENT_TOLERANCE_PX = 12
export const ICONS_VIEWPORT = { width: 720, height: 700 }
export const STICKY_TREE_VIEWPORT = { width: 1280, height: 520 }

const EXPECTED_FAVOURITE_LABELS = [
  'Documents',
  'Downloads',
  'Code',
  'E:',
  'Screenshots',
  'invoices',
  'Music',
  'builds',
  'Desktop',
]

export async function expectCommandBarReady(toolbar: Locator) {
  await expect(toolbar.getByRole('button', { name: 'Back in Left pane' })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'Up in Left pane' })).toBeVisible()
  await expect(
    toolbar.getByRole('button', { name: 'Create new folder in Left pane' }),
  ).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'Create new file in Left pane' })).toBeVisible()
  await expect(
    toolbar.getByRole('button', { name: 'Calculate all folder sizes in Left pane' }),
  ).toBeVisible()
  await expect(toolbar.getByRole('textbox', { name: 'Left pane filter' })).toBeVisible()
  const refresh = toolbar.getByRole('button', { name: 'Refresh Left pane' })
  await refresh.focus()
  await expect(refresh).toBeFocused()
}

export async function prepareIconsView(page: Page) {
  const leftPane = leftPaneRegion(page)
  const grid = page.getByRole('grid', { name: /Icons for/ })
  await expect(grid).toHaveAttribute('aria-colcount', '1')
  const longName = grid.getByRole('gridcell', { name: /A very long photograph filename/ })
  await longName.click()
  await page.keyboard.press(cutShortcut)
  await expect(grid.getByRole('gridcell', { name: 'Hidden reference.txt' })).toBeVisible()
  await grid.getByRole('gridcell', { name: 'Mountain preview.png' }).click()
  await page.keyboard.press('F2')
  await expect(page.getByLabel('Rename Mountain preview.png')).toBeVisible()
  return leftPane
}

export async function prepareThumbnailsView(page: Page) {
  const leftPane = leftPaneRegion(page)
  const grid = page.getByRole('grid', { name: /Large thumbnails for/ })
  await expect(grid.getByRole('img').first()).toBeVisible()
  await expect(grid.getByRole('gridcell', { name: 'Unsupported artwork.psd' })).toBeVisible()
  const preview = grid.getByRole('gridcell', { name: 'Mountain preview.png' })
  await preview.click()
  await page.keyboard.press(cutShortcut)
  await grid.getByRole('gridcell', { name: 'Unreadable scan.tiff' }).click()
  await page.keyboard.press('F2')
  await expect(page.getByLabel('Rename Unreadable scan.tiff')).toBeVisible()
  return leftPane
}

export async function dragMarqueeSelection(page: Page) {
  await expect(page.getByRole('row', { name: /Documents/ }).first()).toBeVisible()
  const scroller = page.getByTestId('file-pane-scroll-left')
  const box = await requireBox(scroller)

  // Start below the (short) fixture list, in genuinely empty background, and
  // drag up over the rows — starting a mousedown on a row selects just that
  // row instead, matching Explorer.
  await page.mouse.move(box.x + MARQUEE_START_OFFSET_X, box.y + MARQUEE_START_OFFSET_Y)
  await page.mouse.down()
  await page.mouse.move(box.x + MARQUEE_END_OFFSET_X, box.y + MARQUEE_END_OFFSET_Y, {
    steps: MARQUEE_DRAG_STEPS,
  })
  await expect(page.getByTestId('marquee-selection')).toBeVisible()
}

export async function prepareFolderTreeSidebar(page: Page) {
  const sidebar = page.locator('aside').first()
  const treeScroll = page.getByTestId('folder-tree-scroll')
  await expect(treeScroll.getByRole('button', { name: 'Designs', exact: true })).toBeVisible()
  await expect(treeScroll.getByRole('button', { name: '3 other folders' })).toBeVisible()
  await expect(treeScroll.locator('[data-capacity-level="warning"]')).toBeVisible()
  await expect(treeScroll.locator('[data-capacity-level="critical"]')).toBeVisible()
  await expect(page.getByTestId('favourites-panel').getByText('Drop folders here')).toBeVisible()
  const firstRow = treeScroll.getByRole('treeitem').first().getByRole('button').last()
  await firstRow.focus()
  await expect(firstRow).toBeFocused()
  return sidebar
}

export async function prepareStickyTreeSidebar(page: Page) {
  const treeScroll = page.getByTestId('folder-tree-scroll')
  await expect(treeScroll).toBeVisible()
  await expect(treeScroll.getByRole('button', { name: 'Designs', exact: true })).toBeVisible()
  // Reveal every folded level so the tree is long enough to scroll the
  // (capped) pinned band into place.
  const foldRows = treeScroll.getByRole('button', { name: /other folders?$/ })
  // Dispatch the clicks so the pointer never rests on the tree; a real click
  // leaves a hover tint on whichever row the reveal shifts under it.
  while ((await foldRows.count()) > 0) {
    await foldRows.first().dispatchEvent('click')
  }
  await treeScroll.evaluate((element, top) => {
    element.scrollTop = top
  }, STICKY_TREE_SCROLL_TOP_PX)
  return page.locator('aside').first()
}

export async function prepareFavouritesSidebar(page: Page) {
  const panel = page.getByTestId('favourites-panel')
  await expect(panel.locator('[data-favourite-row]')).toHaveText(EXPECTED_FAVOURITE_LABELS)
  await expect(panel.getByRole('button', { name: 'Code', exact: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Downloads', exact: true }).click({ button: 'right' })
  await page
    .getByRole('menu', { name: 'Downloads' })
    .getByRole('menuitem', { name: 'Rename Favourite' })
    .click()
  await expect(panel.getByRole('textbox', { name: 'Rename favourite Downloads' })).toBeFocused()
  const handle = page.getByRole('separator', { name: 'Resize favourites' })
  // A zero-height divider never counts as visible to hover(); point at it
  // directly, where its grab zone overhangs the line.
  const box = await requireBox(handle)
  await page.mouse.move(boxCenter(box).x, box.y)
  return page.locator('aside').first()
}

export async function waitForExpandedQueueSettled(page: Page) {
  const finalEvent = playwrightFixtures.queue.expandedQueueFinalProgressEvent
  await expect(page.getByRole('region', { name: 'Job queue' })).toBeVisible()
  await expect(
    page.getByRole('progressbar', {
      name: `Copying ${formatCount(finalEvent.totalItems)} items`,
    }),
  ).toHaveAttribute('aria-valuenow', String(Math.round(finalEvent.progressPercent)))
  await page.getByRole('button', { name: 'Show items' }).first().click()
  await expect(page.getByRole('button', { name: 'Hide items' }).first()).toHaveAttribute(
    'aria-expanded',
    'true',
  )
  // The chart is throttled, so wait until its filled extent reaches the final
  // seeded percent before capturing (condition-based, no fixed delay).
  await expect(
    page.locator('[data-testid="throughput-chart-fill-extent"]').first(),
  ).toHaveAttribute('width', String(finalEvent.progressPercent))
  await expect(page.locator('[data-testid="throughput-chart"]').first()).toHaveAttribute(
    'data-scale-settled',
    'true',
  )
}

export async function expectSubmenuBesideParent(
  page: Page,
  submenuParent: Locator,
  submenu: Locator,
) {
  const [submenuParentBox, submenuBox] = await Promise.all([
    requireBox(submenuParent),
    requireBox(submenu),
  ])
  const viewportWidth = page.viewportSize()?.width ?? Number.POSITIVE_INFINITY
  expect(submenuBox.x).toBeGreaterThanOrEqual(SUBMENU_VIEWPORT_MARGIN_PX)
  expect(submenuBox.x + submenuBox.width).toBeLessThanOrEqual(
    viewportWidth - SUBMENU_VIEWPORT_MARGIN_PX,
  )
  expect(Math.abs(submenuBox.y - submenuParentBox.y)).toBeLessThanOrEqual(
    SUBMENU_VERTICAL_ALIGNMENT_TOLERANCE_PX,
  )
}

export async function triggerAdminPermissionsDialog(page: Page) {
  const newFolderDialog = await openNewFolderDialog(page)
  await page.getByLabel('Folder name').fill('Reports')
  await newFolderDialog.getByRole('button', { name: 'Create', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Administrator permissions needed' })
  await expect(dialog).toBeVisible()
  return dialog
}
