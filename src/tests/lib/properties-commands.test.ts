import { beforeEach, describe, expect, it, vi } from 'vitest'
import { showPropertiesDialog, toPropertiesDialogItem } from '@/lib/properties-commands'
import { ipc } from '@/tests/ipc-mock'
import { usePropertiesDialogStore } from '@/stores/properties-dialog-store'
import { testRootFile, testRootFolder } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

describe('properties commands', () => {
  beforeEach(() => {
    usePropertiesDialogStore.getState().close()
  })

  it('opens the fallback properties dialog when native properties are unsupported', async () => {
    ipc.override('show_properties', () => ({ handled: false, message: 'unsupported' }))

    await showPropertiesDialog([toPropertiesDialogItem(testRootFile('Beta'))])

    expect(usePropertiesDialogStore.getState().dialog).toMatchObject({
      items: [expect.objectContaining({ path: windowsChildPath(TEST_ROOT, 'Beta') })],
    })
  })

  it('attempts native properties for multi-selection and falls back when unsupported', async () => {
    const nativeProperties = vi.fn(() => ({ handled: true, message: 'properties-opened' }))
    ipc.override('show_properties', nativeProperties)

    await showPropertiesDialog([
      toPropertiesDialogItem(testRootFolder('Alpha')),
      toPropertiesDialogItem(testRootFile('Beta')),
    ])

    expect(nativeProperties).toHaveBeenCalledWith({
      paths: [windowsChildPath(TEST_ROOT, 'Alpha'), windowsChildPath(TEST_ROOT, 'Beta')],
    })
    expect(usePropertiesDialogStore.getState().dialog).toBeNull()
  })
})
