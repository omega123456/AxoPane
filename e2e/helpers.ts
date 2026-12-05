import { expect, type Locator, type Page } from '@playwright/test'
import type { PlaywrightScenario } from '../src/tests/playwright-fixtures'

async function injectScenario(page: Page, scenario: PlaywrightScenario) {
  await page.addInitScript((value) => {
    window.__PLAYWRIGHT_IPC_SCENARIO__ = value
  }, scenario)

  // The app derives keyboard hints and the Windows-only native shell-extension
  // menu section from `navigator.platform`. Pin it per scenario so platform
  // dependent UI is deterministic regardless of the host OS the run happens on.
  if (scenario.platform) {
    await page.addInitScript((platform) => {
      Object.defineProperty(navigator, 'platform', {
        configurable: true,
        get: () => (platform === 'macos' ? 'MacIntel' : 'Win32'),
      })
    }, scenario.platform)
  }
}

export async function gotoScenario(page: Page, scenario: PlaywrightScenario) {
  await injectScenario(page, scenario)
  await page.goto('/')
}

const settingsSectionButtons = {
  keybindings: { name: 'Keybindings' },
  columns: { name: 'Columns' },
  layout: { name: 'View and layout' },
  searchIndex: { name: 'Search index', exact: true },
  dates: { name: 'Dates', exact: true },
  updates: { name: 'Updates' },
  logs: { name: 'Logs' },
}

export async function openSettingsSection(
  page: Page,
  section: keyof typeof settingsSectionButtons,
) {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', settingsSectionButtons[section]).click()
}

export type PaneName = 'Left pane' | 'Right pane'

export type ScenarioOverrides = Pick<PlaywrightScenario, 'platform' | 'commands' | 'commandErrors'>

export const NARROW_DUAL_PANE_VIEWPORT = { width: 720, height: 520 }

export function withOverrides(
  scenario: PlaywrightScenario,
  overrides: ScenarioOverrides,
): PlaywrightScenario {
  return {
    ...scenario,
    ...overrides,
    commands: { ...scenario.commands, ...overrides.commands },
  }
}

export function paneRegion(page: Page, paneName: PaneName) {
  return page.getByRole('region', { name: paneName })
}

export function leftPaneRegion(page: Page) {
  return paneRegion(page, 'Left pane')
}

export function rightPaneRegion(page: Page) {
  return paneRegion(page, 'Right pane')
}

export function settingsDialog(page: Page) {
  return page.getByRole('dialog', { name: 'Settings' })
}

export async function rightClickPane(page: Page, paneName: PaneName) {
  await paneRegion(page, paneName).click({ button: 'right' })
}

export async function openNewFolderDialog(page: Page) {
  await rightClickPane(page, 'Left pane')
  await page.getByRole('menuitem', { name: 'New folder' }).click()
  return page.getByRole('dialog', { name: 'New folder' })
}

export async function openPropertiesDialog(page: Page, rowName: string) {
  const menu = await openRowContextMenu(page, rowName)
  await menu.getByRole('menuitem', { name: 'Properties' }).click()
  return page.getByRole('dialog', { name: 'Properties' })
}

export async function openDeletePermanentlyDialog(page: Page, rowName: string) {
  const menu = await openRowContextMenu(page, rowName)
  await menu.getByRole('menuitem', { name: 'Delete permanently' }).click()
  return page.getByRole('dialog', { name: 'Confirm delete' })
}

export async function expandJobQueue(page: Page) {
  await page.getByRole('button', { name: 'Expand job queue' }).click()
}

/** The visible card inside a modal's full-window overlay. */
export function dialogPanel(dialog: Locator) {
  return dialog.locator(':scope > div')
}

export const cutShortcut = process.platform === 'darwin' ? 'Meta+x' : 'Control+x'

export async function openRowContextMenu(page: Page, rowName: string) {
  await page
    .getByRole('row', { name: new RegExp(escapeRegExp(rowName)) })
    .first()
    .click({ button: 'right' })
  const menu = page.getByRole('menu', { name: rowName })
  await expect(menu).toBeVisible()
  return menu
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const CLIP_PADDING_PX = 8

type Box = { x: number; y: number; width: number; height: number }

export async function requireBox(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('missing element geometry')
  return box
}

/** The page area covering every locator, so detached popups share one screenshot. */
export async function unionClip(page: Page, locators: Locator[]): Promise<Box> {
  const boxes = await Promise.all(locators.map(requireBox))
  const viewport = page.viewportSize()
  if (!viewport) throw new Error('missing viewport size')
  const left = Math.max(0, Math.min(...boxes.map((box) => box.x)) - CLIP_PADDING_PX)
  const top = Math.max(0, Math.min(...boxes.map((box) => box.y)) - CLIP_PADDING_PX)
  const right = Math.min(
    viewport.width,
    Math.max(...boxes.map((box) => box.x + box.width)) + CLIP_PADDING_PX,
  )
  const bottom = Math.min(
    viewport.height,
    Math.max(...boxes.map((box) => box.y + box.height)) + CLIP_PADDING_PX,
  )
  return { x: left, y: top, width: right - left, height: bottom - top }
}

const DRAG_STEP_COUNT = 6

export type Point = { x: number; y: number }

const HALF_DIVISOR = 2

export function boxCenter(box: Box): Point {
  return { x: box.x + box.width / HALF_DIVISOR, y: box.y + box.height / HALF_DIVISOR }
}

export async function centerOf(locator: Locator): Promise<Point> {
  return boxCenter(await requireBox(locator))
}

export async function pressAndDragBetweenPoints(page: Page, start: Point, end: Point) {
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: DRAG_STEP_COUNT })
}

export async function emitNativeDragPosition(page: Page, point: Point) {
  await page.evaluate((viewportPoint) => {
    const ratio = window.devicePixelRatio || 1
    window.__PLAYWRIGHT_IPC_EMIT__?.('drag://position', {
      cursorX: viewportPoint.x * ratio,
      cursorY: viewportPoint.y * ratio,
      frameWidth: window.innerWidth * ratio,
      frameHeight: window.innerHeight * ratio,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    })
  }, point)
}

/** Starts an OS-owned drag of a Left pane row and moves the pointer onto another row. */
export async function startNativeDragOntoRow(
  page: Page,
  rows: { source: RegExp; target: RegExp },
): Promise<Point> {
  const pane = leftPaneRegion(page)
  const source = pane.getByRole('row', { name: rows.source }).first()
  const target = pane.getByRole('row', { name: rows.target }).first()
  await expect(target).toBeVisible()
  await source.dispatchEvent('dragstart')
  const pointer = await centerOf(target)
  await emitNativeDragPosition(page, pointer)
  return pointer
}

export async function pressAndDragInWholePixelSteps(page: Page, source: Locator, target: Locator) {
  const start = await centerOf(source)
  const end = await centerOf(target)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let step = 1; step <= DRAG_STEP_COUNT; step++) {
    const progress = step / DRAG_STEP_COUNT
    const pointerX = start.x + Math.round((end.x - start.x) * progress)
    const pointerY = start.y + Math.round((end.y - start.y) * progress)
    await page.mouse.move(pointerX, pointerY)
  }
}
