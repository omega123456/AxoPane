import { describe, expect, it, vi } from 'vitest'
import { loadIndexStorage, rebuildIndex } from '@/lib/index-storage-commands'
import { ipc } from '@/tests/ipc-mock'

const STORAGE = {
  directory: '/Users/alex/Library/Caches/com.axopane.app',
  sizeBytes: 2048,
  folderCount: 3,
  fileCount: 7,
}

const UNSUPPORTED = new Error('unsupported')

describe('index-storage-commands', () => {
  it('loads what Rust reports about the saved index', async () => {
    ipc.override('folder_size_index_storage', STORAGE)

    await expect(loadIndexStorage()).resolves.toEqual(STORAGE)
  })

  it('asks Rust to rebuild the index', async () => {
    const rebuild = vi.fn()
    ipc.override('rebuild_folder_size_index', rebuild)

    await rebuildIndex()

    expect(rebuild.mock.calls).toEqual([[undefined]])
  })

  it('degrades to no storage and no rebuild when the commands are unsupported', async () => {
    ipc.reject('folder_size_index_storage', UNSUPPORTED)
    ipc.reject('rebuild_folder_size_index', UNSUPPORTED)

    await expect(loadIndexStorage()).resolves.toBeNull()
    await expect(rebuildIndex()).resolves.toBeUndefined()
  })
})
