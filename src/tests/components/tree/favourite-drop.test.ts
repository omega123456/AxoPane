import { afterEach, describe, expect, it, vi, onTestFinished } from 'vitest'
import {
  canDropOnFavourite,
  dropAtFavouritesEnd,
  dropOntoFavourite,
} from '@/components/tree/favourite-drop'
import { useConfigStore } from '@/stores/config-store'
import { stubStoreAction } from '@/tests/utils/stores'

const SLOT_INDEX = 2
const NEXT_SLOT_INDEX = 3
const END_OF_THREE_FAVOURITES = 3
const SECOND_APPEND_INDEX = 2
const SLOT = { path: '/fav', index: SLOT_INDEX }
const ORIGINAL_CONFIG = useConfigStore.getState()

function fileTransfer(items: { path: string; isDir: boolean }[]) {
  return {
    kind: 'file-transfer' as const,
    sourcePaneId: 'left' as const,
    sourceDir: '/',
    items: items.map((item) => ({ ...item, id: item.path, name: item.path, sizeBytes: null })),
  }
}

describe('favourite drop', () => {
  afterEach(() => {
    useConfigStore.setState(ORIGINAL_CONFIG, true)
  })

  it('accepts favourites and transfers that carry a folder', () => {
    expect(canDropOnFavourite({ kind: 'favourite', path: '/a' })).toBe(true)
    expect(canDropOnFavourite(fileTransfer([{ path: '/d', isDir: true }]))).toBe(true)
    expect(canDropOnFavourite(fileTransfer([{ path: '/f', isDir: false }]))).toBe(false)
    expect(canDropOnFavourite(null)).toBe(false)
  })

  it('reorders a dragged favourite unless it is dropped on itself', async () => {
    const reorderFavourite = vi.fn(async () => undefined)
    onTestFinished(stubStoreAction(useConfigStore, 'reorderFavourite', reorderFavourite))
    await dropOntoFavourite({ kind: 'favourite', path: '/a' }, SLOT)
    await dropOntoFavourite({ kind: 'favourite', path: '/fav' }, SLOT)
    expect(reorderFavourite.mock.calls).toEqual([['/a', SLOT_INDEX]])
  })

  it('adds dropped folders in order at the slot and ignores files', async () => {
    const addFavourite = vi.fn(async () => undefined)
    onTestFinished(stubStoreAction(useConfigStore, 'addFavourite', addFavourite))
    const drag = fileTransfer([
      { path: '/one', isDir: true },
      { path: '/file', isDir: false },
      { path: '/two', isDir: true },
    ])
    await dropOntoFavourite(drag, SLOT)
    await dropOntoFavourite(null, SLOT)
    expect(addFavourite.mock.calls).toEqual([
      ['/one', SLOT_INDEX],
      ['/two', NEXT_SLOT_INDEX],
    ])
  })

  it('moves a dragged favourite to the end of the list', async () => {
    const reorderFavourite = vi.fn(async () => undefined)
    useConfigStore.setState({ favourites: ['/a', '/b', '/c'], reorderFavourite: reorderFavourite })
    await dropAtFavouritesEnd({ kind: 'favourite', path: '/a' })
    expect(reorderFavourite).toHaveBeenCalledWith('/a', END_OF_THREE_FAVOURITES)
  })

  it('appends dropped folders in order after the existing favourites', async () => {
    const addFavourite = vi.fn(async () => undefined)
    useConfigStore.setState({ favourites: ['/a'], addFavourite: addFavourite })
    const drag = fileTransfer([
      { path: '/one', isDir: true },
      { path: '/file', isDir: false },
      { path: '/two', isDir: true },
    ])
    await dropAtFavouritesEnd(drag)
    await dropAtFavouritesEnd(null)
    expect(addFavourite.mock.calls).toEqual([
      ['/one', 1],
      ['/two', SECOND_APPEND_INDEX],
    ])
  })
})
