import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import { mockElementFromPoint, restoreElementFromPoint } from '@/tests/utils/element-from-point'
import { endNativeDragBridge, subscribeNativeDragPositions } from '@/lib/native-drag-bridge'
import { FilePane } from '@/components/pane/FilePane'
import { useDragStore } from '@/stores/drag-store'
import { useDragCursorStore } from '@/stores/drag-cursor-store'
import { createDeferred } from '@/tests/utils/deferred'
import {
  dragPositionPayload,
  type DragPositionOptions,
  type ViewportPoint,
} from '@/tests/utils/drag-position'
import { fileEntry, testRootFile, testRootFolder } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { resetAppStores, selectEntries, setPaneState } from '@/tests/utils/stores'

const DESTINATION_PATH = 'D:\\dest'
const ENTRY_SIZE_BYTES = 10
const ENTRY_ITEM_COUNT = 1
const POINTER_INSIDE_ROW: ViewportPoint = { x: 10, y: 20 }
const POINTER_OUTSIDE_WINDOW: ViewportPoint = { x: 4000, y: 20 }

function file(name: string) {
  return testRootFile(name, { sizeBytes: ENTRY_SIZE_BYTES })
}

function folder(name: string) {
  return testRootFolder(name, { itemCount: ENTRY_ITEM_COUNT })
}

function dataTransfer() {
  return { setData: vi.fn(), getData: vi.fn(), effectAllowed: '', dropEffect: '' }
}

/**
 * A controllable `start_native_drag`. The real command resolves only once the OS
 * drag session ends (dropped or cancelled), so it stays pending here until a
 * test explicitly finishes it — which is what keeps the in-app drop tests below
 * exercising a live drag.
 */
function nativeDragSession() {
  const paths: string[][] = []
  const session = createDeferred<undefined>()
  ipc.override('start_native_drag', (payload) => {
    paths.push(payload.paths)
    return session.promise
  })

  return {
    paths,
    async end() {
      session.resolve(undefined)
      await act(async () => {
        await session.promise
      })
    },
    async reject(error: unknown) {
      session.reject(error)
      await act(async () => {
        await session.promise.catch(() => {})
      })
    },
  }
}

let nativeDrag: ReturnType<typeof nativeDragSession>
let pendingUnsubscribe: Promise<() => void>

beforeEach(() => {
  resetAppStores()
  useDragStore.getState().end()
  nativeDrag = nativeDragSession()
  endNativeDragBridge()
  // `App` owns this subscription in the real app.
  pendingUnsubscribe = subscribeNativeDragPositions()
})

afterEach(async () => {
  const stopListening = await pendingUnsubscribe
  stopListening()
  restoreElementFromPoint()
})

async function emitDragPosition(point: ViewportPoint, options: DragPositionOptions = {}) {
  await act(async () => {
    ipc.emit('drag://position', dragPositionPayload(point, options))
    await Promise.resolve()
  })
}

/** Moves the OS drag pointer onto `element`, as Rust's position stream would. */
async function dragPointerOnto(element: Element, options: DragPositionOptions = {}) {
  mockElementFromPoint(() => element)
  await emitDragPosition(POINTER_INSIDE_ROW, options)
}

describe('FilePane internal drag-and-drop', () => {
  it('moves a dropped item into a folder row on the same volume', async () => {
    const startOp = vi.fn(() => 'op-1')
    ipc.override('start_op', startOp)
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha'), folder('Target')] })

    render(<FilePane paneId="left" />)
    const pane = within(screen.getByLabelText('Left pane'))
    const source = pane.getByRole('row', { name: /Alpha/ })
    const target = pane.getByRole('row', { name: /Target/ })

    fireEvent.dragStart(source, { dataTransfer: dataTransfer() })
    fireEvent.dragOver(target, { dataTransfer: dataTransfer() })
    // A valid target lights up while hovered.
    expect(target).toHaveClass('ring-light-accent dark:ring-dark-accent')

    fireEvent.drop(target, { dataTransfer: dataTransfer() })

    await waitFor(() => {
      expect(startOp).toHaveBeenCalledWith({
        kind: 'move',
        destinationDir: windowsChildPath(TEST_ROOT, 'Target'),
        items: [{ sourcePath: windowsChildPath(TEST_ROOT, 'Alpha'), name: 'Alpha', sizeBytes: 10 }],
      })
    })
    // The highlight and active drag are cleared afterwards.
    expect(target).not.toHaveClass('ring-light-accent dark:ring-dark-accent')
    expect(useDragStore.getState().drag).toBeNull()
  })

  it('copies across volumes when dropped onto the other pane background', async () => {
    const startOp = vi.fn(() => 'op-2')
    ipc.override('start_op', startOp)
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha')] })
    setPaneState('right', {
      path: 'D:\\dest',
      entries: [fileEntry(windowsChildPath(DESTINATION_PATH, 'Existing'), { id: 'Existing' })],
    })

    render(
      <>
        <FilePane paneId="left" />
        <FilePane paneId="right" />
      </>,
    )
    const source = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    const destScroll = screen.getByTestId('file-pane-scroll-right')

    fireEvent.dragStart(source, { dataTransfer: dataTransfer() })
    fireEvent.dragOver(destScroll, { dataTransfer: dataTransfer() })
    fireEvent.drop(destScroll, { dataTransfer: dataTransfer() })

    await waitFor(() => {
      expect(startOp).toHaveBeenCalledWith({
        kind: 'copy',
        destinationDir: 'D:\\dest',
        items: [{ sourcePath: windowsChildPath(TEST_ROOT, 'Alpha'), name: 'Alpha', sizeBytes: 10 }],
      })
    })
  })

  it('drags the whole selection when the grabbed row is part of it', async () => {
    const startOp = vi.fn(() => 'op-3')
    ipc.override('start_op', startOp)
    setPaneState('left', {
      path: TEST_ROOT,
      entries: [file('Alpha'), file('Beta'), folder('Target')],
    })
    selectEntries('left', ['Alpha', 'Beta'])

    render(<FilePane paneId="left" />)
    const pane = within(screen.getByLabelText('Left pane'))
    fireEvent.dragStart(pane.getByRole('row', { name: /Alpha/ }), { dataTransfer: dataTransfer() })
    fireEvent.drop(pane.getByRole('row', { name: /Target/ }), { dataTransfer: dataTransfer() })

    await waitFor(() => {
      expect(startOp).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [
            { sourcePath: windowsChildPath(TEST_ROOT, 'Alpha'), name: 'Alpha', sizeBytes: 10 },
            { sourcePath: windowsChildPath(TEST_ROOT, 'Beta'), name: 'Beta', sizeBytes: 10 },
          ],
        }),
      )
    })
  })

  it('rejects dropping a folder onto itself', async () => {
    const startOp = vi.fn(() => 'op-4')
    ipc.override('start_op', startOp)
    setPaneState('left', { path: TEST_ROOT, entries: [folder('Self')] })

    render(<FilePane paneId="left" />)
    const self = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Self/ })

    fireEvent.dragStart(self, { dataTransfer: dataTransfer() })
    fireEvent.dragOver(self, { dataTransfer: dataTransfer() })
    // No highlight because the drop is invalid.
    expect(self).not.toHaveClass('ring-light-accent dark:ring-dark-accent')

    fireEvent.drop(self, { dataTransfer: dataTransfer() })
    await Promise.resolve()
    expect(startOp).not.toHaveBeenCalled()
  })
})

describe('FilePane drag-out to other applications', () => {
  it('hands the grabbed row to the OS as an absolute path', async () => {
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha')] })

    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    const transfer = dataTransfer()
    fireEvent.dragStart(row, { dataTransfer: transfer })

    await waitFor(() => {
      expect(nativeDrag.paths).toEqual([[windowsChildPath(TEST_ROOT, 'Alpha')]])
    })
    // The webview drag is cancelled in favour of the OS one, so nothing is
    // written to `dataTransfer`.
    expect(transfer.setData).not.toHaveBeenCalled()
    // In-app drop targets still resolve their payload from the store.
    expect(useDragStore.getState().drag).toMatchObject({
      kind: 'file-transfer',
      sourceDir: TEST_ROOT,
    })
  })

  it('hands the whole selection to the OS when the grabbed row is part of it', async () => {
    setPaneState('left', {
      path: TEST_ROOT,
      entries: [file('Alpha'), file('Beta'), file('Gamma')],
    })
    selectEntries('left', ['Alpha', 'Gamma'])

    render(<FilePane paneId="left" />)
    const pane = within(screen.getByLabelText('Left pane'))
    fireEvent.dragStart(pane.getByRole('row', { name: /Alpha/ }), { dataTransfer: dataTransfer() })

    await waitFor(() => {
      expect(nativeDrag.paths).toEqual([
        [windowsChildPath(TEST_ROOT, 'Alpha'), windowsChildPath(TEST_ROOT, 'Gamma')],
      ])
    })
  })

  it('clears the drag state when the OS drag ends without an in-app drop', async () => {
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha')] })

    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    fireEvent.dragStart(row, { dataTransfer: dataTransfer() })
    await waitFor(() => {
      expect(useDragStore.getState().drag).not.toBeNull()
    })

    await nativeDrag.end()
    expect(useDragStore.getState().drag).toBeNull()
  })

  it('clears the drag state when the OS refuses to start the drag', async () => {
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha')] })

    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    fireEvent.dragStart(row, { dataTransfer: dataTransfer() })
    await waitFor(() => {
      expect(useDragStore.getState().drag).not.toBeNull()
    })

    await nativeDrag.reject(new Error('no drag session'))
    expect(useDragStore.getState().drag).toBeNull()
  })

  it('never starts an OS drag for a trash row, which has no real path', async () => {
    setPaneState('left', {
      path: TEST_ROOT,
      entries: [testRootFile('Deleted', { sizeBytes: ENTRY_SIZE_BYTES, trashId: 'trash-1' })],
    })

    render(<FilePane paneId="left" />)
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Deleted/ })
    fireEvent.dragStart(row, { dataTransfer: dataTransfer() })

    await Promise.resolve()
    expect(nativeDrag.paths).toEqual([])
    expect(useDragStore.getState().drag).toBeNull()
  })
})

describe('FilePane in-app drops during an OS-owned drag', () => {
  it('highlights a folder row the OS pointer moves over and drops onto it', async () => {
    const startOp = vi.fn(() => 'op-native-1')
    ipc.override('start_op', startOp)
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha'), folder('Target')] })

    render(<FilePane paneId="left" />)
    const pane = within(screen.getByLabelText('Left pane'))
    const source = pane.getByRole('row', { name: /Alpha/ })
    const target = pane.getByRole('row', { name: /Target/ })

    fireEvent.dragStart(source, { dataTransfer: dataTransfer() })
    await waitFor(() => {
      expect(nativeDrag.paths).toEqual([[windowsChildPath(TEST_ROOT, 'Alpha')]])
    })

    // The webview sees no DOM drag events for an OS drag; the position stream is
    // what drives the drop target.
    await dragPointerOnto(target)
    expect(target).toHaveClass('ring-light-accent dark:ring-dark-accent')

    await nativeDrag.end()

    await waitFor(() => {
      expect(startOp).toHaveBeenCalledWith({
        kind: 'move',
        destinationDir: windowsChildPath(TEST_ROOT, 'Target'),
        items: [{ sourcePath: windowsChildPath(TEST_ROOT, 'Alpha'), name: 'Alpha', sizeBytes: 10 }],
      })
    })
    expect(target).not.toHaveClass('ring-light-accent dark:ring-dark-accent')
    expect(useDragStore.getState().drag).toBeNull()
  })

  it('drops nothing when the drag ends outside the window', async () => {
    const startOp = vi.fn(() => 'op-native-2')
    ipc.override('start_op', startOp)
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha'), folder('Target')] })

    render(<FilePane paneId="left" />)
    const pane = within(screen.getByLabelText('Left pane'))
    fireEvent.dragStart(pane.getByRole('row', { name: /Alpha/ }), { dataTransfer: dataTransfer() })
    await waitFor(() => {
      expect(nativeDrag.paths).toEqual([[windowsChildPath(TEST_ROOT, 'Alpha')]])
    })

    await dragPointerOnto(pane.getByRole('row', { name: /Target/ }))
    // Pointer leaves the webview — the file belongs to whatever app is under it.
    mockElementFromPoint(() => null)
    await emitDragPosition(POINTER_OUTSIDE_WINDOW)

    await nativeDrag.end()

    expect(startOp).not.toHaveBeenCalled()
    expect(useDragStore.getState().drag).toBeNull()
  })

  it('honours a modifier pressed after the drag has already started', async () => {
    const startOp = vi.fn(() => 'op-native-3')
    ipc.override('start_op', startOp)
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha'), folder('Target')] })

    render(<FilePane paneId="left" />)
    const pane = within(screen.getByLabelText('Left pane'))
    fireEvent.dragStart(pane.getByRole('row', { name: /Alpha/ }), { dataTransfer: dataTransfer() })
    await waitFor(() => {
      expect(nativeDrag.paths).toEqual([[windowsChildPath(TEST_ROOT, 'Alpha')]])
    })

    // No modifier at drag start; Ctrl goes down mid-gesture, which the OS keyboard
    // grab hides from the webview — it only reaches us through the position stream.
    // Windows convention: Ctrl forces a copy of what would otherwise be a move.
    await dragPointerOnto(pane.getByRole('row', { name: /Target/ }), { ctrlKey: true })
    await nativeDrag.end()

    await waitFor(() => {
      expect(startOp).toHaveBeenCalledWith(expect.objectContaining({ kind: 'copy' }))
    })
  })
})

describe('FilePane drag cursor badge', () => {
  it('reports the operation the hovered drop target resolved', async () => {
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha'), folder('Target')] })

    render(<FilePane paneId="left" />)
    const pane = within(screen.getByLabelText('Left pane'))
    fireEvent.dragStart(pane.getByRole('row', { name: /Alpha/ }), { dataTransfer: dataTransfer() })
    await waitFor(() => {
      expect(nativeDrag.paths).toEqual([[windowsChildPath(TEST_ROOT, 'Alpha')]])
    })

    // Same volume, no modifier: a move.
    await dragPointerOnto(pane.getByRole('row', { name: /Target/ }))
    expect(useDragCursorStore.getState().cursor).toMatchObject({ kind: 'move' })

    // Ctrl forces a copy, and the badge follows the same decision the drop will.
    await dragPointerOnto(pane.getByRole('row', { name: /Target/ }), { ctrlKey: true })
    expect(useDragCursorStore.getState().cursor).toMatchObject({ kind: 'copy' })
  })

  it('shows nothing over a target that rejects the drop', async () => {
    setPaneState('left', { path: TEST_ROOT, entries: [folder('Self')] })

    render(<FilePane paneId="left" />)
    const self = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Self/ })
    fireEvent.dragStart(self, { dataTransfer: dataTransfer() })
    await waitFor(() => {
      expect(nativeDrag.paths).toEqual([[windowsChildPath(TEST_ROOT, 'Self')]])
    })

    // Dropping a folder into itself is invalid, so there is no operation to name.
    await dragPointerOnto(self)
    expect(useDragCursorStore.getState().cursor).toBeNull()
  })

  it('clears the badge when the drag ends', async () => {
    setPaneState('left', { path: TEST_ROOT, entries: [file('Alpha'), folder('Target')] })

    render(<FilePane paneId="left" />)
    const pane = within(screen.getByLabelText('Left pane'))
    fireEvent.dragStart(pane.getByRole('row', { name: /Alpha/ }), { dataTransfer: dataTransfer() })
    await waitFor(() => {
      expect(nativeDrag.paths).toEqual([[windowsChildPath(TEST_ROOT, 'Alpha')]])
    })
    await dragPointerOnto(pane.getByRole('row', { name: /Target/ }))
    expect(useDragCursorStore.getState().cursor).not.toBeNull()

    await nativeDrag.end()

    expect(useDragCursorStore.getState().cursor).toBeNull()
  })
})
