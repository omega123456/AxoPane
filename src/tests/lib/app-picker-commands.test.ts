import { afterEach } from 'vitest'
import {
  canSetDefaultApplication,
  getDefaultApplication,
  listApplications,
  setDefaultApplication,
} from '@/lib/app-picker-commands'
import { fixtures } from '@/tests/fixtures'
import { ipc } from '@/tests/ipc-mock'
import type { PropertiesDialogItem } from '@/stores/properties-dialog-store'
import { fileEntry } from '@/tests/utils/entry-fixtures'
import { createPlatformStub } from '@/tests/utils/dom-stubs'

const platform = createPlatformStub()

afterEach(() => {
  platform.restore()
})

const baseFile: PropertiesDialogItem = fileEntry('/Users/example/Report.pdf', {
  id: 'report',
  sizeBytes: 100,
  typeLabel: 'PDF document',
})

describe('canSetDefaultApplication', () => {
  it('is true for a single macOS file with an extension', () => {
    platform.set('MacIntel')
    expect(canSetDefaultApplication([baseFile])).toBe(true)
  })

  it('is false on Windows', () => {
    platform.set('Win32')
    expect(canSetDefaultApplication([baseFile])).toBe(false)
  })

  it('is false for folders', () => {
    platform.set('MacIntel')
    expect(canSetDefaultApplication([{ ...baseFile, isDir: true }])).toBe(false)
  })

  it('is false for multi-selections', () => {
    platform.set('MacIntel')
    expect(
      canSetDefaultApplication([baseFile, { ...baseFile, id: 'other', name: 'Other.pdf' }]),
    ).toBe(false)
  })

  it('is false when the name has no extension', () => {
    platform.set('MacIntel')
    expect(canSetDefaultApplication([{ ...baseFile, name: 'README' }])).toBe(false)
  })

  it('is false for a leading-dot dotfile name', () => {
    platform.set('MacIntel')
    expect(canSetDefaultApplication([{ ...baseFile, name: '.gitignore' }])).toBe(false)
  })

  it('is false when there is no selection at all', () => {
    platform.set('MacIntel')
    expect(canSetDefaultApplication([])).toBe(false)
  })
})

describe('listApplications', () => {
  it('returns the apps from the IPC fixture', async () => {
    const apps = await listApplications()
    expect(apps).toEqual(fixtures.list_applications.apps)
  })

  it('returns an empty list when the IPC call fails', async () => {
    ipc.override('list_applications', () => {
      throw new Error('boom')
    })

    const apps = await listApplications()
    expect(apps).toEqual([])
  })
})

describe('setDefaultApplication', () => {
  const app = {
    name: 'Fixture Preview',
    bundlePath: '/Applications/Fixture Preview.app',
    bundleId: 'com.example.fixture-preview',
    iconDataUrl: null,
  }

  it('resolves the handled status when the backend reports handled', async () => {
    ipc.override('set_default_application', { handled: true, message: 'default-application-set' })

    const result = await setDefaultApplication('/Users/example/Report.pdf', app)
    expect(result).toEqual({ handled: true, message: 'default-application-set' })
  })

  it('resolves the unhandled status when the backend reports unhandled', async () => {
    ipc.override('set_default_application', {
      handled: false,
      message: 'default-application-rejected-dynamic-type',
    })

    const result = await setDefaultApplication('/Users/example/Report.pdf', app)
    expect(result).toEqual({
      handled: false,
      message: 'default-application-rejected-dynamic-type',
    })
  })

  it('resolves an unhandled status with no message when the IPC call throws', async () => {
    ipc.override('set_default_application', () => {
      throw new Error('boom')
    })

    const result = await setDefaultApplication('/Users/example/Report.pdf', app)
    expect(result).toEqual({ handled: false, message: null })
  })
})

describe('getDefaultApplication', () => {
  it('returns the app from the IPC fixture', async () => {
    const result = await getDefaultApplication('/Users/example/Report.pdf')
    expect(result?.name).toBe('Fixture Preview')
  })

  it('returns null when there is no registered default', async () => {
    ipc.override('get_default_application', { app: null })

    const result = await getDefaultApplication('/Users/example/Report.pdf')
    expect(result).toBeNull()
  })

  it('returns null when the IPC call fails', async () => {
    ipc.override('get_default_application', () => {
      throw new Error('boom')
    })

    const result = await getDefaultApplication('/Users/example/Report.pdf')
    expect(result).toBeNull()
  })
})
