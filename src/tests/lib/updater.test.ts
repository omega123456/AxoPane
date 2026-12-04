import { afterEach, describe, expect, it, vi } from 'vitest'
import { ipc } from '@/tests/ipc-mock'
import {
  checkForAppUpdate,
  downloadAndInstallAppUpdate,
  getAppVersion,
  summarizeUpdate,
  type AppUpdate,
} from '@/lib/updater'

const MAC_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'
const WINDOWS_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'

function useTauriRuntime(userAgent: string) {
  ipc.installTauriRuntime()
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  const restart = vi.fn(() => null)
  ipc.overridePlugin('plugin:process|restart', restart)
  return restart
}

function fakeUpdate(overrides: Partial<AppUpdate> = {}): AppUpdate {
  return {
    currentVersion: '0.1.0',
    version: '0.2.0',
    body: 'Fixes',
    date: '2026-06-24',
    downloadAndInstall: vi.fn(() => Promise.resolve()),
    ...overrides,
  }
}

describe('updater', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('relaunches after installing on a non-Windows Tauri runtime', async () => {
    const restart = useTauriRuntime(MAC_USER_AGENT)
    const update = fakeUpdate()

    expect(await downloadAndInstallAppUpdate(update)).toBe(true)

    expect(update.downloadAndInstall).toHaveBeenCalledOnce()
    expect(restart).toHaveBeenCalledOnce()
  })

  it('does not relaunch after installing on a Windows Tauri runtime', async () => {
    const restart = useTauriRuntime(WINDOWS_USER_AGENT)

    expect(await downloadAndInstallAppUpdate(fakeUpdate())).toBe(true)

    expect(restart).not.toHaveBeenCalled()
  })

  it('summarizes an update handle', () => {
    expect(summarizeUpdate(fakeUpdate())).toEqual({
      currentVersion: '0.1.0',
      version: '0.2.0',
      notes: 'Fixes',
      date: '2026-06-24',
    })
  })

  it('does not use the native updater outside a Tauri Windows runtime', async () => {
    expect(await checkForAppUpdate()).toBeNull()
    expect(await downloadAndInstallAppUpdate()).toBe(false)
  })

  it('applies a provided update handle', async () => {
    const update = fakeUpdate()
    expect(await downloadAndInstallAppUpdate(update)).toBe(true)
    expect(update.downloadAndInstall).toHaveBeenCalledOnce()
  })

  it('falls back to the build version outside a Tauri runtime', async () => {
    expect(await getAppVersion()).toBe('0.1.0')
  })

  it('reads the app version from the Tauri runtime', async () => {
    useTauriRuntime(MAC_USER_AGENT)
    ipc.overridePlugin('plugin:app|version', '5.6.1')

    expect(await getAppVersion()).toBe('5.6.1')
  })
})
