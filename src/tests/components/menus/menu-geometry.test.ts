import {
  MENU_VIEWPORT_MARGIN_PX,
  SUBMENU_GAP_PX,
  applyMenuGeometry,
  documentZoom,
  menuAvailableHeight,
  placeMenuAtPoint,
  placePopoverAtTrigger,
  placeSubmenuBesideAnchor,
  toZoomedGeometry,
} from '@/components/menus/menu-geometry'
import { setViewport, withDocumentZoom, type Restore } from '@/tests/utils/dom-stubs'

const VIEWPORT_WIDTH = 800
const VIEWPORT_HEIGHT = 600
const TOP_AND_BOTTOM_MARGINS = 2
const TINY_VIEWPORT_HEIGHT = 4
const MENU_ANCHOR_X = 100
const MENU_ANCHOR_Y = 120
const CORNER_ANCHOR_X = 750
const CORNER_ANCHOR_Y = 550
const MENU_SIZE = { width: 200, height: 300 }
const FLIPPED_LEFT = 550
const FLIPPED_TOP = 250
const SUBMENU_SIZE = { width: 200, height: 100 }
const RIGHT_OPEN_ANCHOR = { left: 100, right: 300, top: 50, bottom: 80 }
const LEFT_OPEN_ANCHOR = { left: 500, right: 700, top: 50, bottom: 80 }
const POPOVER_SIZE = { width: 100, height: 200 }
const TOP_TRIGGER = { left: 10, right: 60, top: 40, bottom: 60 }
const BOTTOM_TRIGGER = { left: 10, right: 60, top: 500, bottom: 520 }
const POPOVER_ABOVE_TOP = 300
const POPOVER_LEFT_OFFSET = 2
const DOUBLE_ZOOM = 2

let restoreViewport: Restore = () => {}
let restoreZoom: Restore = () => {}

function resizeViewport(width: number, height: number) {
  restoreViewport()
  restoreViewport = setViewport(width, height)
}

describe('menu geometry', () => {
  beforeEach(() => resizeViewport(VIEWPORT_WIDTH, VIEWPORT_HEIGHT))

  afterEach(() => {
    restoreViewport()
    restoreViewport = () => {}
    restoreZoom()
  })

  it('leaves the viewport margin above and below the menu', () => {
    expect(menuAvailableHeight()).toBe(
      VIEWPORT_HEIGHT - MENU_VIEWPORT_MARGIN_PX * TOP_AND_BOTTOM_MARGINS,
    )
  })

  it('never reports a negative available height', () => {
    resizeViewport(VIEWPORT_WIDTH, TINY_VIEWPORT_HEIGHT)
    expect(menuAvailableHeight()).toBe(0)
  })

  it('anchors a menu at the point when it fits', () => {
    expect(placeMenuAtPoint(MENU_ANCHOR_X, MENU_ANCHOR_Y, MENU_SIZE)).toEqual({
      left: MENU_ANCHOR_X,
      top: MENU_ANCHOR_Y,
      height: MENU_SIZE.height,
      maxHeight: VIEWPORT_HEIGHT - MENU_VIEWPORT_MARGIN_PX * TOP_AND_BOTTOM_MARGINS,
    })
  })

  it('flips a menu around the point near the bottom-right corner', () => {
    const geometry = placeMenuAtPoint(CORNER_ANCHOR_X, CORNER_ANCHOR_Y, MENU_SIZE)
    expect(geometry.left).toBe(FLIPPED_LEFT)
    expect(geometry.top).toBe(FLIPPED_TOP)
  })

  it('opens a submenu to the anchor right, or left when it would overflow', () => {
    expect(placeSubmenuBesideAnchor(RIGHT_OPEN_ANCHOR, SUBMENU_SIZE).left).toBe(
      RIGHT_OPEN_ANCHOR.right + SUBMENU_GAP_PX,
    )
    expect(placeSubmenuBesideAnchor(LEFT_OPEN_ANCHOR, SUBMENU_SIZE).left).toBe(
      LEFT_OPEN_ANCHOR.left - SUBMENU_SIZE.width - SUBMENU_GAP_PX,
    )
  })

  it('drops a popover below its trigger, or above when there is no room', () => {
    expect(placePopoverAtTrigger(TOP_TRIGGER, POPOVER_SIZE)).toEqual({
      left: MENU_VIEWPORT_MARGIN_PX + POPOVER_LEFT_OFFSET,
      top: TOP_TRIGGER.bottom,
    })
    expect(placePopoverAtTrigger(BOTTOM_TRIGGER, POPOVER_SIZE).top).toBe(POPOVER_ABOVE_TOP)
  })

  it('divides geometry by the document zoom and writes it to the node', () => {
    restoreZoom = withDocumentZoom('2')
    const node = document.createElement('div')
    applyMenuGeometry(node, toZoomedGeometry({ left: 40, top: 20, height: 100 }, DOUBLE_ZOOM))
    expect(node.style.left).toBe('20px')
    expect(node.style.top).toBe('10px')
    expect(node.style.height).toBe('50px')
    expect(node.style.maxHeight).toBe('')
    expect(documentZoom()).toBeGreaterThan(0)
  })
})
