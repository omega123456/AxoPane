import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_RECENT_FOLDERS, useRecentFoldersStore } from '@/stores/recent-folders-store'

const EXTRA_FOLDERS = 5
const HYDRATED_OVERSIZED_COUNT = 30

const store = () => useRecentFoldersStore.getState()

beforeEach(() => {
  store().hydrate([])
})

describe('recent folders store', () => {
  it('records the most recent folder first without duplicates', () => {
    store().record('C:\\Users\\alex')
    store().record('D:\\Photos')
    store().record('c:\\users\\ALEX')
    expect(store().folders).toEqual(['c:\\users\\ALEX', 'D:\\Photos'])
  })

  it('keeps the list unchanged when the folder is already first', () => {
    store().record('/Users/alex')
    const before = store().folders
    store().record('/Users/alex')
    expect(store().folders).toBe(before)
  })

  it('caps the list when recording and hydrating', () => {
    const totalRecorded = MAX_RECENT_FOLDERS + EXTRA_FOLDERS
    for (let index = 0; index < totalRecorded; index += 1) {
      store().record(`/folder-${index}`)
    }
    const expectedRecorded = Array.from(
      { length: MAX_RECENT_FOLDERS },
      (_, offset) => `/folder-${totalRecorded - 1 - offset}`,
    )
    expect(store().folders).toEqual(expectedRecorded)

    store().hydrate(
      Array.from({ length: HYDRATED_OVERSIZED_COUNT }, (_, index) => `/saved-${index}`),
    )
    const expectedHydrated = Array.from(
      { length: MAX_RECENT_FOLDERS },
      (_, index) => `/saved-${index}`,
    )
    expect(store().folders).toEqual(expectedHydrated)
  })
})
