import { beforeEach } from 'vitest'
import { clipboardEntries, snapshotFromOs, useClipboardStore } from '@/stores/clipboard-store'
import { ipc } from '../ipc-mock'

const SAMPLE_REPORT_BYTES = 12

beforeEach(() => {
  useClipboardStore.getState().clearClipboard()
})

describe('clipboard-store', () => {
  it('adopts the file paths another application put on the OS clipboard', async () => {
    ipc.override('read_file_clipboard', {
      mode: 'move',
      items: [{ path: '/fixture/reports/Report.txt', name: 'Report.txt' }],
    })

    await useClipboardStore.getState().syncFromOs()

    const state = useClipboardStore.getState().snapshot
    expect(state?.mode).toBe('move')
    expect(state?.sourcePaneId).toBeNull()
    expect(state?.entries).toEqual([
      { path: '/fixture/reports/Report.txt', name: 'Report.txt', sizeBytes: null },
    ])
  })

  it('keeps the in-app clipboard when the OS reports the same paths', async () => {
    useClipboardStore.getState().setClipboard({
      mode: 'move',
      sourcePaneId: 'left',
      entries: [
        { path: '/fixture/reports/Report.txt', name: 'Report.txt', sizeBytes: SAMPLE_REPORT_BYTES },
      ],
    })
    ipc.override('read_file_clipboard', {
      mode: 'copy',
      items: [{ path: '/fixture/reports/Report.txt', name: 'Report.txt' }],
    })

    await useClipboardStore.getState().syncFromOs()

    const state = useClipboardStore.getState().snapshot
    expect(state?.mode).toBe('move')
    expect(state?.sourcePaneId).toBe('left')
    expect(state?.entries[0].sizeBytes).toBe(SAMPLE_REPORT_BYTES)
  })

  it('clears the clipboard when the OS clipboard holds no files', async () => {
    useClipboardStore.getState().setClipboard({
      mode: 'copy',
      sourcePaneId: 'left',
      entries: [{ path: '/fixture/reports/Report.txt', name: 'Report.txt', sizeBytes: 12 }],
    })
    ipc.override('read_file_clipboard', { mode: 'copy', items: [] })

    await useClipboardStore.getState().syncFromOs()

    expect(useClipboardStore.getState().snapshot).toBeNull()
  })

  it('leaves the clipboard alone when the read fails', async () => {
    useClipboardStore.getState().setClipboard({
      mode: 'copy',
      sourcePaneId: 'left',
      entries: [{ path: '/fixture/reports/Report.txt', name: 'Report.txt', sizeBytes: 12 }],
    })
    ipc.override('read_file_clipboard', () => {
      throw new Error('clipboard unavailable')
    })

    await useClipboardStore.getState().syncFromOs()

    expect(clipboardEntries(useClipboardStore.getState().snapshot)).toEqual([
      { path: '/fixture/reports/Report.txt', name: 'Report.txt', sizeBytes: SAMPLE_REPORT_BYTES },
    ])
  })

  it('treats a missing snapshot as an empty clipboard', () => {
    expect(clipboardEntries(null)).toEqual([])
  })

  it('keeps an in-app copy on paste until the OS clipboard holds it', async () => {
    const inAppEntries = [{ path: '/a', name: 'a', sizeBytes: 1 }]
    useClipboardStore
      .getState()
      .setClipboard({ mode: 'copy', sourcePaneId: 'right', entries: inAppEntries })

    await useClipboardStore.getState().syncBeforePaste()
    expect(clipboardEntries(useClipboardStore.getState().snapshot)).toEqual(inAppEntries)

    useClipboardStore.getState().confirmOsWrite(inAppEntries)
    await useClipboardStore.getState().syncBeforePaste()
    expect(useClipboardStore.getState().snapshot).toBeNull()
  })

  it('ignores the confirmation of a write that a newer copy replaced', () => {
    const replacedEntries = [{ path: '/a', name: 'a', sizeBytes: 1 }]
    useClipboardStore.getState().setClipboard({
      mode: 'copy',
      sourcePaneId: 'left',
      entries: [{ path: '/b', name: 'b', sizeBytes: 1 }],
    })

    useClipboardStore.getState().confirmOsWrite(replacedEntries)

    expect(useClipboardStore.getState().snapshot?.onOsClipboard).toBe(false)
  })

  it('treats an in-app copy as confirmed once the OS reports the same paths', async () => {
    useClipboardStore.getState().setClipboard({
      mode: 'copy',
      sourcePaneId: 'left',
      entries: [{ path: '/a', name: 'a', sizeBytes: 1 }],
    })
    ipc.override('read_file_clipboard', { mode: 'copy', items: [{ path: '/a', name: 'a' }] })

    await useClipboardStore.getState().syncFromOs()

    expect(useClipboardStore.getState().snapshot?.onOsClipboard).toBe(true)
  })

  it('builds a snapshot from OS items, or none when the OS holds no files', () => {
    expect(snapshotFromOs({ mode: 'copy', items: [] })).toBeNull()
    expect(snapshotFromOs({ mode: 'move', items: [{ path: '/a', name: 'a' }] })).toEqual({
      mode: 'move',
      sourcePaneId: null,
      entries: [{ path: '/a', name: 'a', sizeBytes: null }],
      onOsClipboard: true,
    })
  })
})
