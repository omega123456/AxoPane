import { beforeEach } from 'vitest'
import { useDragStore } from '@/stores/drag-store'
import type { DragPayload } from '@/lib/drag-drop'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

const payload: DragPayload = {
  kind: 'file-transfer',
  sourcePaneId: 'left',
  sourceDir: TEST_ROOT,
  items: [
    {
      id: 'a',
      name: 'Alpha',
      path: windowsChildPath(TEST_ROOT, 'Alpha'),
      isDir: false,
      sizeBytes: 1,
    },
  ],
}

beforeEach(() => {
  useDragStore.getState().end()
})

describe('drag store', () => {
  it('starts with no active drag', () => {
    expect(useDragStore.getState().drag).toBeNull()
  })

  it('holds the active payload while a drag is in flight and clears it on end', () => {
    useDragStore.getState().begin(payload)
    expect(useDragStore.getState().drag).toEqual(payload)

    useDragStore.getState().end()
    expect(useDragStore.getState().drag).toBeNull()
  })
})
