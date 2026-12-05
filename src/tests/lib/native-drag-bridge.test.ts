import { afterEach, beforeEach } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { dragPositionPayload, type DragPositionOptions } from '@/tests/utils/drag-position'
import { mockElementFromPoint, restoreElementFromPoint } from '@/tests/utils/element-from-point'
import {
  beginNativeDragBridge,
  endNativeDragBridge,
  subscribeNativeDragPositions,
} from '@/lib/native-drag-bridge'

const FIRST_TARGET_X = 10
const JITTER_X = 11
const SECOND_TARGET_X = 50
const OUTSIDE_WINDOW_X = 999
const TARGET_Y = 20
const DRAG_STEP_ONE_Y = 21
const DRAG_STEP_TWO_Y = 22
const DRAG_FURTHER_Y = 25
const TITLE_BAR_HEIGHT = 32

/**
 * jsdom has no layout, so `elementFromPoint` is scripted per test: each x maps to
 * the element standing at that spot.
 */
function hitTest(points: Record<number, Element | null>) {
  mockElementFromPoint((pointerX: number) => points[pointerX] ?? null)
}

function target(id: string) {
  const element = document.createElement('div')
  element.dataset.testid = id
  document.body.append(element)
  return element
}

function record(element: HTMLElement, events: string[]) {
  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
    element.addEventListener(type, () => events.push(`${element.dataset.testid ?? ''}:${type}`))
  }
}

async function emitPosition(pointerX: number, pointerY: number, options: DragPositionOptions = {}) {
  ipc.emit('drag://position', dragPositionPayload({ x: pointerX, y: pointerY }, options))
  // The bridge subscribes asynchronously; let that settle before asserting.
  await Promise.resolve()
}

let pendingUnsubscribe: Promise<() => void>

beforeEach(() => {
  document.body.innerHTML = ''
  endNativeDragBridge()
  pendingUnsubscribe = subscribeNativeDragPositions()
})

afterEach(async () => {
  const stopListening = await pendingUnsubscribe
  stopListening()
  restoreElementFromPoint()
})

describe('native drag bridge', () => {
  it('replays cursor positions as drag events on the element under the pointer', async () => {
    const row = target('row')
    const events: string[] = []
    record(row, events)
    hitTest({ [FIRST_TARGET_X]: row })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)
    await emitPosition(FIRST_TARGET_X, DRAG_FURTHER_Y)

    expect(events).toEqual(['row:dragenter', 'row:dragover', 'row:dragover'])
  })

  it('subtracts the window chrome so the pointer lands where the user sees it', async () => {
    const row = target('row')
    const events: string[] = []
    record(row, events)
    // Only viewport y=20 resolves to the row; a title bar left uncorrected would
    // shift every hit down by its height — one row, in practice.
    const hits: number[] = []
    mockElementFromPoint((pointerX: number, pointerY: number) => {
      hits.push(pointerY)
      const isTitleBarCorrectedHit = pointerX === FIRST_TARGET_X && pointerY === TARGET_Y
      return isTitleBarCorrectedHit ? row : null
    })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y, { windowChromeHeight: TITLE_BAR_HEIGHT })

    expect(hits).toEqual([TARGET_Y])
    expect(events).toEqual(['row:dragenter', 'row:dragover'])
  })

  it('leaves the previous target when the pointer moves onto another one', async () => {
    const first = target('first')
    const second = target('second')
    const events: string[] = []
    record(first, events)
    record(second, events)
    hitTest({ [FIRST_TARGET_X]: first, [SECOND_TARGET_X]: second })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)
    events.length = 0
    await emitPosition(SECOND_TARGET_X, TARGET_Y)

    expect(events).toEqual(['first:dragleave', 'second:dragenter', 'second:dragover'])
  })

  it('treats a re-rendered row as the same target, not a boundary crossing', async () => {
    const row = target('row')
    row.dataset.entryId = 'Alpha'
    const events: string[] = []
    record(row, events)
    // A re-render swaps the row's DOM node; the old one is left detached, so
    // element identity (and `contains`) can no longer recognise it.
    const rerendered = target('row')
    rerendered.dataset.entryId = 'Alpha'
    record(rerendered, events)
    hitTest({ [FIRST_TARGET_X]: row, [JITTER_X]: rerendered })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)
    row.remove()
    events.length = 0
    await emitPosition(JITTER_X, TARGET_Y)

    expect(events).toEqual(['row:dragover'])
  })

  it('does not churn leave/enter when the hit-test flips between a row and its child', async () => {
    const row = target('row')
    const label = document.createElement('span')
    row.append(label)
    const events: string[] = []
    record(row, events)
    hitTest({ [FIRST_TARGET_X]: row, [JITTER_X]: label })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)
    events.length = 0
    // Sub-pixel jitter over the same row resolves to the row, then its text span.
    await emitPosition(JITTER_X, TARGET_Y)
    await emitPosition(FIRST_TARGET_X, TARGET_Y)

    // Only dragover — a leave/enter pair here clears and re-sets the drop
    // highlight, which reads as flicker at 60 Hz.
    expect(events).toEqual(['row:dragover', 'row:dragover'])
  })

  it('names the element on the other side of a real boundary crossing', async () => {
    const first = target('first')
    const second = target('second')
    const related: (EventTarget | null)[] = []
    first.addEventListener('dragleave', (event) => {
      related.push((event as MouseEvent).relatedTarget)
    })
    second.addEventListener('dragenter', (event) => {
      related.push((event as MouseEvent).relatedTarget)
    })
    hitTest({ [FIRST_TARGET_X]: first, [SECOND_TARGET_X]: second })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)
    await emitPosition(SECOND_TARGET_X, TARGET_Y)

    // Drop handlers use relatedTarget to tell a real exit from an internal move.
    expect(related).toEqual([second, first])
  })

  it('drops on the last hovered target when the OS session ends', async () => {
    const row = target('row')
    const events: string[] = []
    record(row, events)
    hitTest({ [FIRST_TARGET_X]: row })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)
    events.length = 0
    endNativeDragBridge()

    expect(events).toEqual(['row:drop'])
  })

  it('drops nothing when the drag ends outside the window', async () => {
    const row = target('row')
    const events: string[] = []
    record(row, events)
    hitTest({ [FIRST_TARGET_X]: row, [OUTSIDE_WINDOW_X]: null })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)
    // Pointer left the webview — this is a drop into another application.
    await emitPosition(OUTSIDE_WINDOW_X, TARGET_Y)
    events.length = 0
    endNativeDragBridge()

    expect(events).toEqual([])
  })

  it('ignores positions once the drag is over', async () => {
    const row = target('row')
    const events: string[] = []
    record(row, events)
    hitTest({ [FIRST_TARGET_X]: row })

    beginNativeDragBridge()
    endNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)

    expect(events).toEqual([])
  })

  it('tracks modifiers pressed mid-drag, which the webview never sees as key events', async () => {
    const row = target('row')
    const seen: boolean[] = []
    row.addEventListener('dragover', (event) => {
      seen.push((event as MouseEvent).metaKey)
    })
    hitTest({ [FIRST_TARGET_X]: row })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)
    // Cmd goes down partway through the gesture.
    await emitPosition(FIRST_TARGET_X, DRAG_STEP_ONE_Y, { metaKey: true })
    await emitPosition(FIRST_TARGET_X, DRAG_STEP_TWO_Y)

    expect(seen).toEqual([false, true, false])
  })

  it('drops with the modifiers held at the moment of the drop', async () => {
    const row = target('row')
    let dropMeta: boolean | undefined
    row.addEventListener('drop', (event) => {
      dropMeta = (event as MouseEvent).metaKey
    })
    hitTest({ [FIRST_TARGET_X]: row })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)
    await emitPosition(FIRST_TARGET_X, DRAG_STEP_ONE_Y, { metaKey: true })
    endNativeDragBridge()

    // Copy-vs-move is decided at drop time, so the last known state is the one
    // that counts.
    expect(dropMeta).toBe(true)
  })

  it('exposes a dataTransfer that drop targets can set a dropEffect on', async () => {
    const row = target('row')
    let dropEffect: string | undefined
    row.addEventListener('dragover', (event) => {
      const transfer = event.dataTransfer
      if (transfer) {
        transfer.dropEffect = 'move'
        dropEffect = transfer.dropEffect
      }
    })
    hitTest({ [FIRST_TARGET_X]: row })

    beginNativeDragBridge()
    await emitPosition(FIRST_TARGET_X, TARGET_Y)

    expect(dropEffect).toBe('move')
  })
})
